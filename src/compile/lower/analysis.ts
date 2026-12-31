// Whole-program facts lowering needs beyond the semantic layer's per-procedure facts:
// - which procedures must be `async` (they can reach a host call, an asynchronous library
//   function, an event, a late-bound interface call, a file statement that may wait on the
//   platform or a class whose Class_Initialize is async);
// - which ByRef parameters can travel by value (never written in the callee, and the callee
//   cannot reach shared state that could alias the argument);
// - which class modules are implemented by others (calls through them stay late-bound);
// - whether object lifetimes are tracked at all (only when some class has a Class_Terminate, or
//   WithEvents variables that must stop handling events once it is gone) and
//   which procedures take part: those that can hold, create or drop an object, or call one that
//   does. Code that never touches objects is compiled exactly as without lifetimes.
// Every fact is a fixpoint over `facts.callees`, so the cost is linear in calls times rounds.
import { takesLent } from '../../order/lent-element';
import { isWritten } from '../../order/with-writes';
import {
	forEachChild,
	type AssignmentStatement,
	type Expression,
	type ForEachStatement,
} from 'vba-interpreter/lang';
import { lazyParams } from './lazy-params';
import type { LowerOptions } from './options';
import type {
	Binding,
	BoundModule,
	BoundProcedure,
	BoundProgram,
	LibraryFunction,
	ParamSymbol,
	StaticType,
	UdtFieldSymbol,
	UdtSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';

const recordsHold = new WeakMap<UdtSymbol, boolean>();

/** A type whose values can hold an object: an object, a Variant, an array or record of them. */
export function holdsObjects(t: StaticType): boolean {
	if (t.kind === 'array') return holdsObjects(t.element);
	if (t.kind !== 'udt') return t.kind === 'object' || t.kind === 'variant';
	let holds = recordsHold.get(t.udt);
	if (holds === undefined) {
		recordsHold.set(t.udt, false);
		holds = t.udt.fields.some((f) => holdsObjects(f.type));
		recordsHold.set(t.udt, holds);
	}
	return holds;
}

/** Whether `Join` or `Filter` is given an array whose elements may be objects, which it reads. */
export const listsObjects = (entry: LibraryFunction, t: StaticType): boolean =>
	(entry.name === 'Join' || entry.name === 'Filter') &&
	t.kind === 'array' &&
	t.element.kind !== 'udt' &&
	holdsObjects(t);

/** What a class module's lifecycle events are named after. */
const eventPrefix = (m: BoundModule): string => (m.kind === 'form' ? 'UserForm' : 'Class');

/** A parameter of a scalar type or for objects, which is a variable of that type. */
const isTyped = (p: ParamSymbol): boolean => p.type.kind === 'scalar' || p.type.kind === 'object';

/** Whether `p` can be given a variable declared As New by reference. */
const readsPlaces = (p: BoundProcedure): boolean =>
	p.params.some(
		(q) =>
			q.paramArray ||
			(q.passing === 'ByRef' && (q.type.kind === 'object' || q.type.kind === 'variant')),
	);

/** Whether `p` can store through a reference to a variable declared as an object. */
const storesThrough = (p: BoundProcedure): boolean =>
	p.params.some(
		(q) => q.paramArray || (q.passing === 'ByRef' && q.type.kind === 'variant' && q.usage.written),
	);

const LOOPS = new Set<string>(['DoLoop', 'While', 'For', 'ForEach']);

type AnyNode = Parameters<typeof forEachChild>[0];

/**
 * File statements that may wait on the platform: they open, close or rename (`Name` is also the
 * kind of a name expression; the statement is the node with an `oldPath`).
 */
const waitsOnPlatform = (node: AnyNode): boolean =>
	node.kind === 'Open' || node.kind === 'Close' || (node.kind === 'Name' && 'oldPath' in node);
/** File statements that store into their variables (the binder records no write for them). */
const FILLING_FILE_STATEMENTS = new Set<string>(['Input', 'LineInput', 'Get']);

const ADDRESS = new Set(['VarPtr', 'StrPtr']);

interface ProcScan {
	/** Touches a module, Static or instance variable that some code writes. */
	sharedState: boolean;
	/** Class modules this procedure instantiates (`New C`, `As New C` variables it touches). */
	readonly creates: Set<BoundModule>;
	/** Calls a member of a class that other classes implement. */
	interfaceCall: boolean;
	/** Reads, stores or creates something that can hold an object. */
	touchesObjects: boolean;
	/** Has a file statement or a DLL call that may wait on the platform. */
	waits: boolean;
	/** Has a file statement that stores into variables (Input #, Line Input #, Get). */
	fillsFromFiles: boolean;
}

const WALKED: ReadonlySet<string> = new Set(['variable', 'implicit', 'param', 'result']);

export class ProgramAnalysis {
	readonly asyncProcs = new Set<BoundProcedure>();
	readonly byValueParams = new Set<ParamSymbol>();
	/** In a debug build, the parameters `byValueParams` would hold otherwise. */
	readonly checkedParams = new Set<ParamSymbol>();
	readonly interfaces = new Set<BoundModule>();
	/** Some class declares Class_Terminate or handles events: object references are counted. */
	readonly lifetimes: boolean;
	/** Procedures that count references, release their locals and collect terminated objects. */
	readonly lifetimeProcs = new Set<BoundProcedure>();
	/**
	 * Procedures with a scalar parameter some call gives what may be an object: its default member is
	 * read, and in a program that counts objects the procedure lets go of what was held meanwhile.
	 */
	readonly asked = new Set<BoundProcedure>();
	/** The Variants some For Each walks: none takes another value inside its loop (error 10). */
	readonly walked = new Set<VariableSymbol | ParamSymbol>();
	/** The Variant fields of records some For Each walks, which take none then either. */
	readonly walkedFields = new Set<UdtFieldSymbol>();
	/**
	 * Some class has a typed ByRef parameter, which a late-bound call can give a Variant: references
	 * to Variants say that they are. A For Each into a ByRef Variant parameter asks them too.
	 */
	marksVariants = false;
	/** A class of the program has a default member: reading an object's can run any of its code. */
	readonly ownDefaults: boolean;
	/** Some procedure uses VarPtr or StrPtr: references carry their variable's key. */
	readonly usesAddresses: boolean;
	/**
	 * Something is declared As New of a class whose Class_Initialize may wait: a reference to it
	 * makes the object where it is read, so what reads one waits too.
	 */
	lazyWaits = false;
	/**
	 * An object variable can be given to a ByRef Variant: a value stored there goes to the default
	 * member of its object, which may wait.
	 */
	letsThrough: boolean;
	private readonly lazyClasses = new Set<BoundModule>();
	private readonly terminators: BoundProcedure[] = [];
	private listsForms = false;
	private readonly scans = new Map<BoundProcedure, ProcScan>();

	constructor(
		private readonly bound: BoundProgram,
		private readonly options: LowerOptions,
	) {
		for (const m of bound.modules) for (const i of m.implements) this.interfaces.add(i);
		const procs = bound.modules.flatMap((m) => m.procedures);
		for (const p of procs) this.scans.set(p, this.scan(p));
		for (const m of bound.modules) {
			const t = m.perInstance ? m.handler(eventPrefix(m), 'Terminate') : null;
			if (t) this.terminators.push(t);
		}
		this.ownDefaults = bound.modules.some((m) => m.hasMe && m.defaultMember != null);
		this.letsThrough = this.ownDefaults;
		this.usesAddresses = procs.some((p) => [...p.facts.library].some((e) => ADDRESS.has(e.name)));
		// `UserForms` lists a form until its last reference goes, and an object handles events until
		// then.
		this.lifetimes =
			this.terminators.length > 0 ||
			bound.modules.some((m) => m.perInstance && m.variables.some((v) => v.withEvents)) ||
			((options.formObjects === true || this.listsForms) &&
				bound.modules.some((m) => m.kind === 'form'));
		if (this.lifetimes) this.solveLifetimes(procs);
		this.solveAsync(procs);
		this.solveByValue(procs);
		const converts = (q: ParamSymbol): boolean =>
			q.passing === 'ByRef' && isTyped(q) && !this.byValueParams.has(q);
		this.marksVariants ||= procs.some((p) => p.module.hasMe && p.params.some(converts));
	}

	private scan(p: BoundProcedure): ProcScan {
		const out: ProcScan = {
			creates: new Set(),
			sharedState: false,
			interfaceCall: false,
			waits: this.isLazy(p.module.name) || (this.options.yields === true && this.mayRunLong(p)),
			fillsFromFiles: false,
			touchesObjects:
				p.module.perInstance ||
				p.params.some((q) => holdsObjects(q.type)) ||
				p.locals.some((v) => holdsObjects(v.type)) ||
				(p.result !== null && holdsObjects(p.result.type)) ||
				p.withBlocks.some((w) => holdsObjects(w.subjectType)) ||
				[...p.facts.library].some((e) => e.mayReturnObject),
		};
		const stack: AnyNode[] = [...p.declaration.body];
		while (stack.length > 0) {
			const node = stack.pop() as AnyNode;
			this.visit(node, out, p.module.basic === true);
			forEachChild(node, (c) => stack.push(c));
		}
		return out;
	}

	private visit(node: AnyNode, out: ProcScan, basic: boolean): void {
		if (node.kind === 'ForEach' && !basic) {
			this.walks((node as ForEachStatement).collection);
			this.marksVariants ||= takesLent(this.bound, node as ForEachStatement);
		}
		if (waitsOnPlatform(node)) out.waits = true;
		// `Me = x`, or `F(1) = x` for a function: a default member, whichever class has it.
		if (node.kind === 'Assignment' && this.reachesDefault((node as AssignmentStatement).target))
			out.waits = true;
		if (FILLING_FILE_STATEMENTS.has(node.kind)) out.fillsFromFiles = true;
		if (node.kind === 'New') {
			const t = this.bound.typeOf(node as never);
			const cls = t.kind === 'object' && t.classModule ? this.bound.module(t.classModule) : null;
			if (cls) out.creates.add(cls);
			if (cls?.kind === 'form') out.waits = true;
			out.touchesObjects = true;
			return;
		}
		if (this.readsElements(node)) out.waits = true;
		this.asks(node);
		const b = this.bound.binding(node as never);
		if (!b) return;
		if (b.kind === 'hostGlobal' && b.name.toLowerCase() === 'userforms') this.listsForms = true;
		if (b.kind === 'declare' || this.usesForm(b)) out.waits = true;
		if (b.kind === 'variable' || b.kind === 'implicit') {
			this.variable(b.symbol, out);
			if (holdsObjects(b.symbol.type)) out.touchesObjects = true;
		}
		if (b.kind === 'udtField' && b.field.isNew) this.creates(b.field.type, out);
		if (b.kind === 'procedure' && b.receiver === 'object' && this.interfaces.has(b.group.module)) {
			out.interfaceCall = true;
		}
	}

	/** Notes a procedure called with what may be an object for a scalar parameter. */
	private asks(node: AnyNode): void {
		const inv = this.bound.invocation(node as never);
		if (inv?.kind !== 'call') return;
		for (const proc of [inv.group.method, inv.group.get, inv.group.let, inv.group.set]) {
			if (!proc) continue;
			const given = (p: ParamSymbol, i: number): boolean => {
				const e = inv.site.params[i]?.expression;
				if (e && p.type.kind === 'variant' && this.bound.typeOf(e).kind === 'object')
					this.letsThrough ||= p.passing === 'ByRef';
				if (p.type.kind !== 'scalar') return false;
				// The last parameter of a Property Let is given the value assigned.
				if (!e) return proc === inv.group.let && i === proc.params.length - 1;
				const { kind } = this.bound.typeOf(e);
				return kind === 'object' || kind === 'variant';
			};
			// Every parameter is looked at: `given` also notes the objects a Variant is given.
			if (proc.params.map(given).includes(true)) this.asked.add(proc);
		}
	}

	/** `Join(a)` or `Filter(a, x)`: the default members of the objects in the array. */
	private readsElements(node: AnyNode): boolean {
		const inv = this.bound.invocation(node as never);
		if (inv?.kind !== 'library') return false;
		const list = inv.site.params[0]?.expression;
		return list != null && listsObjects(inv.entry, this.bound.typeOf(list));
	}

	private reachesDefault(target: Expression): boolean {
		if (target.kind === 'Me') return true;
		const inv = this.bound.invocation(target);
		return inv?.kind === 'call' && (inv.throughResult ?? inv.indexResult ?? false);
	}

	/** `For Each x In v` where `v` is a Variant variable: its name, or a parameter's. */
	private walks(e: Expression): void {
		if (e.kind === 'Paren') return this.walks(e.expression);
		const b = this.bound.binding(e);
		if (b?.kind === 'udtField') this.walkedFields.add(b.field);
		if (!b || !('symbol' in b) || !WALKED.has(b.kind)) return;
		const symbol = b.symbol as VariableSymbol | ParamSymbol;
		if (symbol.type.kind === 'variant') this.walked.add(symbol);
	}

	private isLazy(module: string): boolean {
		return this.options.lazyForms?.has(module.toLowerCase()) ?? false;
	}

	/** Naming a form may load it, which can wait on its host. */
	private usesForm(b: Binding): boolean {
		switch (b.kind) {
			case 'class':
				return b.module.kind === 'form';
			case 'variable':
				return b.symbol.scope === 'module' && this.isLazy(b.symbol.module);
			case 'documentObject':
				return this.isLazy(b.module.name);
			case 'hostGlobal':
				return (this.options.lazyForms?.size ?? 0) > 0;
			default:
				return false;
		}
	}

	/** A loop, a jump back or recursion: what can hold the thread. */
	private mayRunLong(p: BoundProcedure): boolean {
		if (p.facts.hasGoTo || p.facts.hasGoSub || p.facts.hasResume) return true;
		const seen = new Set<BoundProcedure>();
		const calls = [...p.facts.callees];
		while (calls.length > 0) {
			const c = calls.pop() as BoundProcedure;
			if (c === p) return true;
			if (seen.has(c)) continue;
			seen.add(c);
			calls.push(...c.facts.callees);
		}
		const nodes: AnyNode[] = [...p.declaration.body];
		while (nodes.length > 0) {
			const node = nodes.pop() as AnyNode;
			if (LOOPS.has(node.kind)) return true;
			forEachChild(node, (c) => nodes.push(c));
		}
		return false;
	}

	private variable(v: VariableSymbol, out: ProcScan): void {
		if (v.scope !== 'local' && v.scope !== 'result' && isWritten(this.bound, v))
			out.sharedState = true;
		if (v.isNew) this.creates(v.type, out);
	}

	/** Using a place declared As New may make an object of its class. */
	private creates(type: StaticType, out: ProcScan): void {
		const t = type.kind === 'array' ? type.element : type;
		if (t.kind !== 'object' || !t.classModule) return;
		const cls = this.bound.module(t.classModule);
		if (!cls) return;
		out.creates.add(cls);
		this.lazyClasses.add(cls);
		if (cls.kind === 'form') out.waits = true;
	}

	private initializer(cls: BoundModule): BoundProcedure | null {
		return cls.handler(eventPrefix(cls), 'Initialize');
	}

	/**
	 * Procedures that take part in lifetimes: they touch objects (hold, create, read late-bound
	 * members, which may drop objects in a Collection or a class), or call one that does, since a
	 * callee's released locals are collected at the end of the caller's statement.
	 */
	private solveLifetimes(procs: readonly BoundProcedure[]): void {
		// An object of a class may be called late, with any object.
		for (const p of procs)
			if (p.module.hasMe && p.params.some((q) => q.type.kind === 'scalar')) this.asked.add(p);
		for (const p of procs) {
			if (this.asked.has(p)) this.lifetimeProcs.add(p);
			const scan = this.scans.get(p) as ProcScan;
			const f = p.facts;
			// What a debugger evaluates can drop an object in any procedure.
			const used = scan.touchesObjects || scan.creates.size > 0 || f.dynamic || f.implicitCalls;
			if (used || this.options.debug) {
				this.lifetimeProcs.add(p);
			}
		}
		let changed = true;
		while (changed) {
			changed = false;
			for (const p of procs) {
				if (this.lifetimeProcs.has(p)) continue;
				if ([...p.facts.callees].some((c) => this.lifetimeProcs.has(c))) {
					this.lifetimeProcs.add(p);
					changed = true;
				}
			}
		}
	}

	/** Whether the object of some place declared As New may have to wait. */
	private lazyMayWait(): boolean {
		return [...this.lazyClasses].some((c) => {
			const init = this.initializer(c);
			return init !== null && this.asyncProcs.has(init);
		});
	}

	/** A Class_Terminate can wait on a host, so collecting terminated objects can too. */
	private terminateMayWait(): boolean {
		return this.terminators.some((t) => this.asyncProcs.has(t));
	}

	private solveAsync(procs: readonly BoundProcedure[]): void {
		if (this.options.debug) {
			for (const p of procs) this.asyncProcs.add(p);
			this.lazyWaits = this.lazyMayWait();
			return;
		}
		for (const p of procs) {
			const f = p.facts;
			const scan = this.scans.get(p) as ProcScan;
			if (
				f.dynamic ||
				f.raisesEvents ||
				scan.interfaceCall ||
				scan.waits ||
				f.implicitCalls ||
				[...f.library].some((e) => e.async) ||
				(this.letsThrough && storesThrough(p))
			) {
				this.asyncProcs.add(p);
			}
		}
		let changed = true;
		while (changed) {
			changed = false;
			this.lazyWaits ||= this.lazyMayWait();
			for (const p of procs) {
				if (this.asyncProcs.has(p)) continue;
				const scan = this.scans.get(p) as ProcScan;
				const viaCall = [...p.facts.callees].some((c) => this.asyncProcs.has(c));
				const viaNew = [...scan.creates].some((c) => {
					const init = this.initializer(c);
					return init !== null && this.asyncProcs.has(init);
				});
				const viaTerminate = this.lifetimeProcs.has(p) && this.terminateMayWait();
				if (viaCall || viaNew || viaTerminate || (this.lazyWaits && readsPlaces(p))) {
					this.asyncProcs.add(p);
					changed = true;
				}
			}
		}
	}

	/**
	 * ByRef parameters that can travel by value: only in a leaf procedure (no callees, no late or
	 * dynamic access, no events, no `New`, no Static locals, no implicit default-member call, which
	 * could run code) that writes none of its ByRef
	 * parameters and touches no module or instance variable written anywhere. Then nothing can
	 * write the caller's variable while the procedure runs, so a copy reads the same. This does not
	 * use `facts.writesShared`, which misses writes through late calls, RaiseEvent arguments,
	 * Static locals and default-member Lets (pending in the semantic layer); the tests in
	 * `pipeline/byref.test.ts` pin those cases.
	 */
	private solveByValue(procs: readonly BoundProcedure[]): void {
		// A debugger may assign to any parameter, so a debug build passes these by reference too.
		const into = this.options.debug ? this.checkedParams : this.byValueParams;
		const lazy = this.lazyClasses.size > 0 ? lazyParams(this.bound, procs) : new Set();
		for (const p of procs) {
			const f = p.facts;
			const scan = this.scans.get(p) as ProcScan;
			const leaf =
				f.callees.size === 0 &&
				!this.usesAddresses &&
				!f.dynamic &&
				!f.raisesEvents &&
				scan.creates.size === 0 &&
				!scan.sharedState &&
				!f.implicitCalls &&
				!scan.fillsFromFiles &&
				p.statics.length === 0 &&
				!p.params.some((q) => q.passing === 'ByRef' && isWritten(this.bound, q));
			if (!leaf) continue;
			for (const param of p.params) {
				if (param.passing === 'ByRef' && !param.paramArray && !lazy.has(param)) into.add(param);
			}
		}
	}
}
