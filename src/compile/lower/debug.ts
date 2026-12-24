// The debug build: what a program compiled with a debugger carries besides its ordinary code. Each
// procedure registers a frame (`$df`) that hands out references to its variables on demand, and
// each statement asks it whether to pause (`if ($df.at(n)) await $df.pause()`), at the places
// vba-interpreter's debugger does: once per statement, at every condition of an If, a Case or a
// loop, never at a label, a declaration or Next. Without a debugger nothing here is emitted.
import type { Span } from 'vba-interpreter/lang';
import type {
	BoundProcedure,
	BoundProgram,
	ParamSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import type { DebugField, DebugPoint, DebugTable } from '../abi/debug-table';
import {
	array,
	arrow,
	awaitExpr,
	cond,
	constStmt,
	exprStmt,
	ifStmt,
	lit,
	method,
	rtCall,
	seq,
} from '../ir/build';
import type { JsExpr, JsId, JsStmt } from '../ir/nodes';
import type { ProcContext, ProgramContext } from './context';
import { DEBUG_FRAME, ERL_AT_ERROR, ME } from './internal';
import type { Lowering } from './lowering';
import { reprOf } from './repr';

/** What a watch can reach in a paused procedure, by identifier. */
export interface DebugScope {
	readonly ctx: ProcContext;
	/** The names the debugger lists, in the order of the frame's references. */
	readonly variables: readonly string[];
	/** Parameters, the result and locals: position `i` is reference `i` of the frame. */
	readonly refs: readonly JsId[];
	/** What is read but never assigned: `Me`, With subjects, local constants, a ParamArray. */
	readonly values: readonly JsId[];
}

/** The pause points and frames of one program. */
export class DebugBuild {
	readonly points: DebugPoint[] = [];
	readonly scopes: DebugScope[] = [];

	table(bound: BoundProgram, fields: ProgramContext['fields']): DebugTable {
		const classes = new Map<string, DebugField[]>();
		for (const m of bound.modules) {
			if (!m.perInstance) continue;
			const list = m.variables.map((v): DebugField => {
				const r = reprOf(v.type);
				const vt = r.kind === 'array' ? r.elemVt : r.vt;
				return {
					name: v.name,
					key: fields.get(v) as string,
					repr: r.kind,
					vt,
					...(v.isNew ? { isNew: true as const } : {}),
				};
			});
			classes.set(m.name.toLowerCase(), list);
		}
		const procedures = this.scopes.map(({ ctx, variables }) => ({
			module: ctx.module.name,
			procedure: ctx.proc.name,
			variables,
			types: [...ctx.proc.params, ...slotsOf(ctx.proc), ...ctx.proc.statics].map(declaredVt),
			...(ctx.proc.module.hasMe ? { me: true as const } : {}),
			...(ctx.proc.consts.length > 0
				? { constants: ctx.proc.consts.map((c) => c.name.toLowerCase()) }
				: {}),
			...(ctx.module.options.compareText ? { compareText: true as const } : {}),
		}));
		return { points: this.points, procedures, classes };
	}
}

const slotsOf = (proc: BoundProcedure): readonly VariableSymbol[] => [
	...(proc.result ? [proc.result] : []),
	...proc.locals,
];

/** `DebugProcedure.types` of one variable. */
function declaredVt(s: ParamSymbol | VariableSymbol): number {
	const { type } = s;
	if ('paramArray' in s && s.paramArray) return 0;
	if (type.kind === 'variant') return 12;
	if (type.kind === 'object') return type.className === null ? 9 : -9;
	return type.kind === 'scalar' && !type.fixedLength ? type.vt : 0;
}

interface Located {
	readonly span: Span;
}

function point(ctx: ProcContext, { span }: Located, stop: boolean): JsExpr | null {
	const points = ctx.program.debug?.points;
	if (!points) return null;
	const { line, column } = span.start;
	points.push(stop ? { line, column, stop } : { line, column });
	return method(DEBUG_FRAME, 'at', lit(points.length - 1));
}

const pause = (): JsExpr => awaitExpr(method(DEBUG_FRAME, 'pause'));

/** The pause before a statement (none without a debugger). */
export function pauseBefore(ctx: ProcContext, at: Located, stop = false): JsStmt[] {
	const test = point(ctx, at, stop);
	return test ? [ifStmt(test, [exprStmt(pause())])] : [];
}

/** `test`, with a pause before each evaluation of it. */
export function pauseIn(ctx: ProcContext, at: Located, test: JsExpr): JsExpr {
	const due = point(ctx, at, false);
	return due ? seq(cond(due, pause(), lit(null)), test) : test;
}

/** The pause after a call that may have been a false `Debug.Assert`. */
export function pauseAfter(ctx: ProcContext): JsStmt[] {
	if (!ctx.program.debug) return [];
	return [ifStmt(method(DEBUG_FRAME, 'after'), [exprStmt(pause())])];
}

/** A procedure body inside its debugger frame, once its variables are declared. */
export function debugFrame(ctx: ProcContext, L: Lowering, body: readonly JsStmt[]): JsStmt[] {
	const build = ctx.program.debug;
	if (!build) return [...body];
	const { proc, program } = ctx;
	const local = (s: ParamSymbol | VariableSymbol): JsId => ctx.frame.get(s) as JsId;
	const slots = slotsOf(proc);
	const values = [
		...(proc.module.hasMe ? [ME] : []),
		...ctx.withTemps.values(),
		...proc.consts.flatMap((c) => (program.consts.has(c) ? [] : [ctx.frame.get(c) as JsId])),
		...proc.params.filter((p) => p.paramArray).map(local),
		...(ctx.flat ? [ERL_AT_ERROR] : []),
	];
	const symbols = [...proc.params, ...slots, ...proc.statics];
	const index =
		build.scopes.push({
			ctx,
			variables: symbols.map((s) => s.name),
			refs: [...proc.params, ...slots].map(local),
			values,
		}) - 1;
	const refs = [
		...proc.params.map((p) => L.places.param(p).ref()),
		...[...slots, ...proc.statics].map((v) => L.places.slot(v).ref()),
	];
	// The dispatch loop's own variables stay visible to the frame.
	const from = body.findIndex((s) => s.k !== 'let');
	const enter = rtCall('dbg', lit(index), arrow([], array(refs)), arrow([], array(values)));
	return [
		...body.slice(0, from),
		constStmt(DEBUG_FRAME, enter),
		{
			k: 'try',
			block: body.slice(from),
			param: null,
			handler: null,
			finalizer: [exprStmt(method(DEBUG_FRAME, 'leave'))],
		},
	];
}
