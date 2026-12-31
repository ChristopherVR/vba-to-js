// Compiles one module. `declare` gives every module-level entity its identifier before any code
// is lowered (procedures call each other in any order); `emit` lowers the module into the
// program's sections: types, constants, variables, classes, functions, registrations and the
// state initialiser that `End` re-runs.
import {
	VARIANT,
	type BoundModule,
	type BoundProcedure,
	type StaticType,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import {
	array,
	arrow,
	assign,
	constStmt,
	exprStmt,
	letStmt,
	lit,
	method,
	prop,
	rt,
	rtCall,
} from '../ir/build';
import type { JsExpr, JsId, JsStmt } from '../ir/nodes';
import { markedName } from '../../order/default-members';
import { handedInterfaces } from '../../order/handed-interfaces';
import { holdsObjects } from './analysis';
import { checkedClass } from './checked-class';
import { ME, ProcContext, type ProgramContext } from './context';
import { LowerError } from './errors';
import { InitialValues } from './init';
import { Lowering } from './lowering';
import { ProcedureCompiler } from './procedure';
import { createObject } from './expr/objects';
import { reprOf } from './repr';

/** The program's output, by section, in the order the program runs them. */
export interface ProgramSections {
	readonly types: JsStmt[];
	readonly consts: JsStmt[];
	readonly variables: JsStmt[];
	readonly classes: JsStmt[];
	readonly functions: JsStmt[];
	readonly registrations: JsStmt[];
	/** Statements of the state initialiser (`$.defInit`). */
	readonly init: JsStmt[];
}

const KIND: Readonly<Record<string, string>> = {
	Sub: 'call',
	Function: 'call',
	PropertyGet: 'get',
	PropertyLet: 'let',
	PropertySet: 'set',
};

export class ModuleCompiler {
	private readonly procedures: ProcedureCompiler;

	constructor(private readonly program: ProgramContext) {
		this.procedures = new ProcedureCompiler(program);
	}

	declare(m: BoundModule): void {
		const p = this.program;
		const q = m.name;
		if (m.perInstance) p.classes.set(m, p.names.mint('class', m.name));
		if (m.kind === 'document') {
			p.classes.set(m, p.names.mint('class', m.name));
			p.documents.set(m, p.names.mint('module', `${m.name}_doc`));
		}
		for (const proc of m.procedures) {
			p.procs.set(proc, p.names.mint('proc', `${proc.name}_${proc.kind}`, q));
		}
		const shared = [...m.variables, ...m.procedures.flatMap((x) => x.statics)];
		for (const v of shared) {
			if (m.perInstance) p.fields.set(v, p.names.mint('field', v.name, q).name);
			else p.moduleVars.set(v, p.names.mint(v.scope === 'static' ? 'static' : 'module', v.name, q));
			if (v.withEvents) this.declareEvents(m, v);
		}
		for (const d of m.declares) p.declares.set(d, p.names.mint('module', `${d.name}_dll`, q));
		for (const u of m.udts) p.udts.set(u, p.names.mint('udt', u.name, q));
		for (const c of m.consts) p.consts.set(c, p.names.mint('const', c.name, q));
		for (const e of m.enums) {
			for (const member of e.members) {
				p.consts.set(member, p.names.mint('const', `${e.name}_${member.name}`, q));
			}
		}
	}

	private declareEvents(m: BoundModule, v: VariableSymbol): void {
		const p = this.program;
		const handlers = p.names.mint('module', `${v.name}_handlers`, m.name);
		const slot = m.perInstance
			? { field: p.names.mint('field', `${v.name}_events`, m.name).name, id: null }
			: { field: null, id: p.names.mint('module', `${v.name}_events`, m.name) };
		p.eventSlots.set(v, { ...slot, handlers });
	}

	/** `$.defDll(...)` of each Declare statement of the module. */
	private defineDeclares(m: BoundModule, out: ProgramSections): void {
		const vtOf = (t: StaticType) => lit(t.kind === 'scalar' ? t.vt : null);
		for (const d of m.declares) {
			const { lib, alias, procedureKind } = d.declaration;
			const params = d.params.flatMap((p) => [
				lit(p.name),
				vtOf(p.type),
				lit(p.byVal),
				lit(p.optional),
				lit(p.paramArray),
			]);
			const returns = procedureKind === 'Sub' ? lit(undefined) : vtOf(d.returns ?? VARIANT);
			const entry = lit(alias ?? d.name);
			out.consts.push(
				constStmt(
					this.program.declares.get(d) as JsId,
					rtCall('defDll', lit(d.name), lit(lib), entry, returns, array(params)),
				),
			);
		}
	}

	emit(m: BoundModule, out: ProgramSections): void {
		this.defineDeclares(m, out);
		const ctx = new ProcContext(this.program, m, null);
		const L = new Lowering(ctx);
		const init = new InitialValues(L);
		const shared = [...m.variables, ...m.procedures.flatMap((x) => x.statics)];
		if (m.perInstance)
			out.classes.push(this.defineClass(m, shared, (v) => init.of(v.type, v.bounds)));
		else {
			for (const v of shared) {
				const id = this.program.moduleVars.get(v) as JsId;
				out.variables.push(letStmt(id));
				out.init.push(exprStmt(assign(id, init.of(v.type, v.bounds))));
			}
		}
		if (m.kind === 'document') this.defineDocument(m, out, []);
		if (m.perInstance) this.publicFields(m, out);
		this.emitEvents(m, shared, out);
		if (this.program.isLazyForm(m.name)) out.registrations.push(this.lazyForm(m, shared, init));
		for (const proc of m.procedures) {
			const id = this.program.procs.get(proc) as JsId;
			out.functions.push({ k: 'function', fn: this.procedures.compile(proc, id) });
			out.registrations.push(this.register(m, proc, id));
		}
	}

	/** The class behind a document module, and its object. */
	private defineDocument(m: BoundModule, out: ProgramSections, broken: readonly JsExpr[]): void {
		const cls = this.program.classes.get(m) as JsId;
		const doc = this.program.documents.get(m) as JsId;
		out.classes.push(
			constStmt(
				cls,
				rtCall(
					'defClass',
					lit(m.name),
					arrow([ME], []),
					lit(null),
					lit(null),
					array([]),
					...(broken.length > 0 ? [lit(false), ...broken] : []),
				),
			),
		);
		out.classes.push(constStmt(doc, rtCall('defDoc', lit(m.name), cls)));
	}

	/** The public variables of a class module, reachable as `obj.Name`. */
	private publicFields(m: BoundModule, out: ProgramSections): void {
		const cls = this.program.classes.get(m) as JsId;
		for (const v of m.variables) {
			if (!v.isPublic) continue;
			const r = reprOf(v.type);
			const vt = r.kind === 'array' ? r.elemVt : r.vt;
			const key = lit(this.program.fields.get(v) as string);
			// `Public Items As New Collection`: created the first time it is read through the class.
			const create =
				v.isNew && v.type.kind === 'object'
					? arrow([], createObject(this.program, v.type))
					: lit(null);
			// `Set watcher.Source = x` connects the handlers as a Set inside the class does.
			const events = this.program.eventSlots.get(v);
			const slot = events ? [lit(events.field), arrow([], events.handlers)] : [];
			// An object of another class is error 13, as in a variable.
			const only = checkedClass(v.type);
			if (only !== null) slot.push(...(events ? [] : [lit(null), lit(null)]), lit(only));
			out.registrations.push(
				exprStmt(rtCall('defField', cls, lit(v.name), key, lit(r.kind), lit(vt), create, ...slot)),
			);
		}
	}

	/**
	 * A module with compile errors: its names exist, so the rest of the program loads and runs, but
	 * each of its procedures raises the module's compile error when reached (VBA compiles a module
	 * when it is first used).
	 */
	emitBroken(m: BoundModule, out: ProgramSections): void {
		this.defineDeclares(m, out);
		const ctx = new ProcContext(this.program, m, null);
		const init = new InitialValues(new Lowering(ctx));
		const shared = [...m.variables, ...m.procedures.flatMap((x) => x.statics)];
		if (m.perInstance) {
			out.classes.push(
				this.defineClass(m, shared, (v) => this.initialOrEmpty(init, v), this.compileError(m)),
			);
			this.publicFields(m, out);
		}
		if (m.kind === 'document') this.defineDocument(m, out, this.compileError(m));
		if (!m.perInstance) {
			for (const v of shared) {
				const id = this.program.moduleVars.get(v) as JsId;
				out.variables.push(letStmt(id));
				out.init.push(exprStmt(assign(id, this.initialOrEmpty(init, v))));
			}
		}
		this.emitEvents(m, shared, out);
		for (const proc of m.procedures) {
			const id = this.program.procs.get(proc) as JsId;
			const fn = {
				id,
				params: [],
				rest: null,
				async: false,
				body: [exprStmt(rtCall('broken', lit(m.name)))],
			};
			out.functions.push({ k: 'function', fn });
			out.registrations.push(this.register(m, proc, id));
		}
	}

	/** What raises the compile error of a class module when one of its members is called. */
	private compileError(m: BoundModule): readonly JsExpr[] {
		return [arrow([], rtCall('broken', lit(m.name)))];
	}

	/** A variable's initial value, or Empty when its declaration cannot be lowered. */
	private initialOrEmpty(init: InitialValues, v: VariableSymbol): JsExpr {
		try {
			return init.of(v.type, v.bounds);
		} catch (e) {
			if (e instanceof LowerError) return rt('E');
			throw e;
		}
	}

	private defineClass(
		m: BoundModule,
		fields: readonly VariableSymbol[],
		initial: (v: VariableSymbol) => JsExpr,
		broken: readonly JsExpr[] = [],
	): JsStmt {
		const body: JsStmt[] = [];
		for (const v of fields) {
			const key = this.program.fields.get(v) as string;
			body.push(exprStmt(assign(prop(prop(ME, 'f'), key), initial(v))));
		}
		for (const v of fields) {
			const slot = this.program.eventSlots.get(v);
			if (slot?.field)
				body.push(exprStmt(assign(prop(prop(ME, 'f'), slot.field), rtCall('eventSlot'))));
		}
		const id = this.program.classes.get(m) as JsId;
		const views = handedInterfaces(this.program.bound);
		const handed = m.implements.filter((i) => views.has(i)).map((i) => lit(i.name));
		return constStmt(
			id,
			rtCall(
				'defClass',
				lit(m.name),
				arrow([ME], body),
				lit(markedName(m, 'defaultMember')),
				lit(markedName(m, 'newEnum')),
				array(m.implements.map((i) => lit(i.name))),
				...(m.kind === 'form' || broken.length || handed.length ? [lit(m.kind === 'form')] : []),
				...(handed.length && !broken.length ? [lit(null)] : broken),
				...(handed.length ? [array(handed)] : []),
			),
		);
	}

	/**
	 * `$.lazyForm(doc, clear)`: a document that loads as a UserForm on first use. `clear` is what
	 * Unload does to the module: objects released, events disconnected, initial values again.
	 */
	private lazyForm(m: BoundModule, vars: readonly VariableSymbol[], init: InitialValues): JsStmt {
		const body: JsStmt[] = [];
		for (const v of vars) {
			const id = this.program.moduleVars.get(v) as JsId;
			const slot = this.program.eventSlots.get(v)?.id;
			if (slot) body.push(exprStmt(method(slot, 'unbind')));
			if (this.program.lifetimes && holdsObjects(v.type)) body.push(exprStmt(rtCall('rl', id)));
			body.push(exprStmt(assign(id, init.of(v.type, v.bounds))));
		}
		const doc = this.program.documents.get(m) as JsId;
		return exprStmt(rtCall('lazyForm', doc, arrow([], body)));
	}

	/** Handler maps and slots of the module's WithEvents variables. */
	private emitEvents(m: BoundModule, vars: readonly VariableSymbol[], out: ProgramSections): void {
		for (const v of vars) {
			const slot = this.program.eventSlots.get(v);
			if (!slot) continue;
			const entries: JsExpr[] = [];
			for (const [event, proc] of m.eventHandlers.get(v.name.toLowerCase()) ?? []) {
				entries.push(
					lit(event),
					this.program.procs.get(proc) as JsId,
					lit(this.program.sigs.encode(proc)),
				);
			}
			out.registrations.push(constStmt(slot.handlers, rtCall('handlers', array(entries))));
			if (slot.id) {
				out.variables.push(letStmt(slot.id));
				out.init.push(exprStmt(assign(slot.id, rtCall('eventSlot'))));
			}
		}
	}

	private register(m: BoundModule, proc: BoundProcedure, id: JsId): JsStmt {
		const kind = lit(KIND[proc.kind] ?? 'call');
		const sig = lit(this.program.sigs.encode(proc));
		if (m.perInstance) {
			const cls = this.program.classes.get(m) as JsId;
			const params = array(proc.params.map((x) => lit(x.name)));
			// Friend members are callable early-bound only: late binding never reaches them (438).
			const late = proc.isPublic && proc.declaration.scope !== 'Friend';
			return exprStmt(rtCall('defMember', cls, lit(proc.name), kind, id, sig, params, lit(late)));
		}
		const self = m.kind === 'document' ? [this.program.documents.get(m) as JsId] : [];
		return exprStmt(rtCall('defProc', lit(m.name), lit(proc.name), kind, id, sig, ...self));
	}
}
