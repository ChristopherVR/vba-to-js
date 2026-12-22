// Compiles one procedure to a JavaScript function: frame identifiers for its parameters, result,
// locals and local constants; a prologue that fills omitted Optional parameters and initialises
// the frame; the body through the structured or the flat sink; then the execution limits.
import type { BoundProcedure, ParamSymbol } from 'vba-interpreter/semantic';
import {
	assign,
	bin,
	constStmt,
	exprStmt,
	ifStmt,
	letStmt,
	lit,
	returnStmt,
	rt,
	rtCall,
} from '../ir/build';
import { holdsObjects } from './analysis';
import type { JsExpr, JsFunction, JsId, JsStmt } from '../ir/nodes';
import { ME, ProcContext, type ProgramContext } from './context';
import { debugFrame } from './debug';
import { locate, LowerError } from './errors';
import { ControlFlowError, ControlFlowLowerer } from './flow/dispatch';
import { InitialValues } from './init';
import { AWAIT_SLOT, FRAME } from './internal';
import { LifetimeInstrumenter } from './lifetime';
import { LimitInstrumenter } from './limits';
import { Lowering } from './lowering';
import { reprOf } from './repr';
import { FlatSink, StructuredSink } from './stmt/sink';
import { StatementLowerer } from './stmt/statements';

export class ProcedureCompiler {
	private readonly limits = new LimitInstrumenter();

	constructor(private readonly program: ProgramContext) {}

	compile(proc: BoundProcedure, id: JsId): JsFunction {
		return locate(proc.declaration.span, () => this.lower(proc, id));
	}

	private lower(proc: BoundProcedure, id: JsId): JsFunction {
		const ctx = new ProcContext(this.program, proc.module, proc);
		const L = new Lowering(ctx);
		const init = new InitialValues(L);
		const params = proc.params.map((p) => {
			const pid = ctx.names.mint('param', p.name);
			ctx.frame.set(p, pid);
			return pid;
		});
		const frame: JsStmt[] = [];
		if (proc.result) {
			const rid = ctx.names.mint('local', proc.name);
			ctx.frame.set(proc.result, rid);
		}
		for (const v of proc.locals) ctx.frame.set(v, ctx.names.mint('local', v.name));
		// Optional parameters, the result and locals are initialised in declaration order.
		for (const p of proc.params) frame.push(...this.optional(L, p));
		// Local constants can size strings or arrays. Those needed to initialize
		// Static storage already exist in the module-level constant table.
		for (const c of proc.consts) {
			if (this.program.consts.has(c)) continue;
			const cid = ctx.names.mint('const', c.name);
			const value = L.expr(c.value);
			const repr = c.type ? reprOf(c.type) : value.repr;
			ctx.frame.set(c, cid);
			this.program.constReprs.set(c, repr);
			frame.push(constStmt(cid, c.type ? L.coerce.toRepr(value, repr) : value.expr));
		}
		if (proc.result) {
			frame.push(letStmt(ctx.frame.get(proc.result) as JsId, init.of(proc.result.type, null)));
		}
		for (const v of proc.locals) {
			frame.push(letStmt(ctx.frame.get(v) as JsId, init.of(v.type, v.bounds)));
		}
		const exitValue = (): JsExpr | null => this.exitValue(L, proc);
		const body = this.body(ctx, L, exitValue);
		const temps = ctx.temps.map((t) => letStmt(t));
		if (ctx.isAsync) temps.push(letStmt(AWAIT_SLOT));
		const life = new LifetimeInstrumenter(ctx, L);
		const fn: JsFunction = {
			id,
			params: [...(proc.module.hasMe ? [ME] : []), ...params],
			rest: null,
			async: ctx.isAsync,
			body: [
				...(ctx.usesFrameKeys ? [constStmt(FRAME, rtCall('fk'))] : []),
				...frame,
				...temps,
				...this.loadForm(L, proc, exitValue),
				...life.prologue(),
				...life.wrap(body),
			],
		};
		return this.limits.instrument(fn);
	}

	/** A procedure of a form that loads on first use: running it is one (`$.uf`, `$.ufi`). */
	private loadForm(L: Lowering, proc: BoundProcedure, exit: () => JsExpr | null): JsStmt[] {
		const doc = this.program.documents.get(proc.module);
		if (!doc || !this.program.isLazyForm(proc.module.name)) return [];
		if (proc.name.toLowerCase() !== 'userform_initialize')
			return [exprStmt(L.settle(rtCall('uf', doc)))];
		return [ifStmt(L.settle(rtCall('ufi', doc)), [returnStmt(exit())])];
	}

	private body(ctx: ProcContext, L: Lowering, exitValue: () => JsExpr | null): JsStmt[] {
		const statements = ctx.proc.declaration.body;
		if (ctx.flat) {
			const sink = new FlatSink(exitValue);
			new StatementLowerer(L, sink).body(statements);
			try {
				const loop = new ControlFlowLowerer(sink.instructions).lower(exitValue());
				const block = debugFrame(ctx, L, loop);
				if (!sink.finalizer.length) return block;
				return [{ k: 'try', block, param: null, handler: null, finalizer: sink.finalizer }];
			} catch (e) {
				// A missing or duplicate label: reported at the procedure.
				if (e instanceof ControlFlowError) throw new LowerError(e.message, null);
				throw e;
			}
		}
		const sink = new StructuredSink(exitValue, () => ctx.temp('loop'));
		new StatementLowerer(L, sink).body(statements);
		const out = sink.body;
		const last = out[out.length - 1];
		if (last?.k !== 'return') out.push(returnStmt(exitValue()));
		return debugFrame(ctx, L, out);
	}

	/** What the procedure returns: its result variable in the return representation. */
	private exitValue(L: Lowering, proc: BoundProcedure): JsExpr | null {
		if (!proc.result) return null;
		const place = L.places.variable(proc.result);
		const ret = this.program.sigs.returns(proc);
		const read = { expr: place.read(), repr: place.repr, type: proc.result.type };
		if (!ret) return null;
		if (place.repr.kind === 'array') return rtCall('vArr', place.read());
		return ret.kind === place.repr.kind ? read.expr : L.coerce.toRepr(read, ret);
	}

	/** `if (a === undefined) a = default;` for an Optional parameter. */
	private optional(L: Lowering, p: ParamSymbol): JsStmt[] {
		if (!p.optional) return [];
		const id = L.ctx.frame.get(p) as JsId;
		const sigs = this.program.sigs;
		const repr = sigs.repr(p);
		let value: JsExpr;
		if (p.defaultValue)
			value = L.stored(p.defaultValue, repr.kind === 'array' ? { kind: 'value', vt: 12 } : repr);
		else if (p.type.kind === 'variant') value = rt('MISSING');
		else value = new InitialValues(L).of(p.type, null);
		if (sigs.byRef(p)) {
			value = L.coerce.toValue({ expr: value, repr, type: p.type });
			if (L.ctx.lifetime && holdsObjects(p.type)) {
				// The procedure's own variable then, released when it leaves.
				const own = L.ctx.temp('own');
				L.ctx.heldWith.push(own);
				const make = exprStmt(assign(id, assign(own, rtCall('own', value))));
				return [letStmt(own, lit(null)), ifStmt(bin('===', id, lit(undefined)), [make])];
			}
			value = rtCall('tmp', value);
		}
		return [ifStmt(bin('===', id, lit(undefined)), [exprStmt(assign(id, value))])];
	}
}
