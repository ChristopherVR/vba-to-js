// Whole-program facts lowering needs beyond the semantic layer's per-procedure facts:
// - which procedures must be `async` (they can reach a host call, an asynchronous library
//   function, an event, a late-bound interface call or a class whose Class_Initialize is async);
// - which ByRef parameters can travel by value (never written in the callee, and the callee
//   cannot reach shared state that could alias the argument);
// - which class modules are implemented by others (calls through them stay late-bound).
// Every fact is a fixpoint over `facts.callees`, so the cost is linear in calls times rounds.
import { forEachChild } from 'vba-interpreter/lang';
import { mayReturnObject } from './object-results';
import type {
	BoundModule,
	BoundProcedure,
	BoundProgram,
	ParamSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';

type AnyNode = Parameters<typeof forEachChild>[0];

/** Expression kinds that read a stored or computed value (literals and operators derive theirs). */
const VALUE_SOURCES: ReadonlySet<string> = new Set(['Name', 'MemberAccess', 'CallOrIndex']);

interface ProcScan {
	/** Touches a module, Static or instance variable that some code writes. */
	sharedState: boolean;
	/** Class modules this procedure instantiates (`New C`, `As New C` variables it touches). */
	readonly creates: Set<BoundModule>;
	/**
	 * Reads a value that may be an object (a Variant or Object-typed name, member, element or call
	 * result): its default member may be evaluated implicitly, and a host may answer that
	 * asynchronously. Conservative until the semantic layer reports implicit default-member use.
	 */
	mayHoldObject: boolean;
	/** Calls a member of a class that other classes implement. */
	interfaceCall: boolean;
}

export class ProgramAnalysis {
	readonly asyncProcs = new Set<BoundProcedure>();
	readonly byValueParams = new Set<ParamSymbol>();
	readonly interfaces = new Set<BoundModule>();
	private readonly scans = new Map<BoundProcedure, ProcScan>();

	constructor(private readonly bound: BoundProgram) {
		for (const m of bound.modules) for (const i of m.implements) this.interfaces.add(i);
		const procs = bound.modules.flatMap((m) => m.procedures);
		for (const p of procs) this.scans.set(p, this.scan(p));
		this.solveAsync(procs);
		this.solveByValue(procs);
	}

	private scan(p: BoundProcedure): ProcScan {
		const out: ProcScan = {
			creates: new Set(),
			sharedState: false,
			mayHoldObject: false,
			interfaceCall: false,
		};
		const stack: AnyNode[] = [...p.declaration.body];
		while (stack.length > 0) {
			const node = stack.pop() as AnyNode;
			this.visit(node, out);
			forEachChild(node, (c) => stack.push(c));
		}
		return out;
	}

	private visit(node: AnyNode, out: ProcScan): void {
		if (node.kind === 'New') {
			const t = this.bound.typeOf(node as never);
			const cls = t.kind === 'object' && t.classModule ? this.bound.module(t.classModule) : null;
			if (cls) out.creates.add(cls);
			return;
		}
		if (VALUE_SOURCES.has(node.kind) && !out.mayHoldObject) {
			const t = this.bound.typeOf(node as never);
			const inv = this.bound.invocation(node as never);
			const b = this.bound.binding(node as never);
			// A library function's own name (the callee of `Len(s)`) is not a value read.
			const simple =
				(inv?.kind === 'library' && !mayReturnObject(inv.entry)) ||
				(b?.kind === 'libraryFunction' && !mayReturnObject(b.entry)) ||
				b?.kind === 'libraryConstant' ||
				b?.kind === 'libraryObject';
			if (!simple && (t.kind === 'variant' || t.kind === 'object')) out.mayHoldObject = true;
		}
		const b = this.bound.binding(node as never);
		if (!b) return;
		if (b.kind === 'variable' || b.kind === 'implicit') this.variable(b.symbol, out);
		if (b.kind === 'procedure' && b.receiver === 'object' && this.interfaces.has(b.group.module)) {
			out.interfaceCall = true;
		}
	}

	private variable(v: VariableSymbol, out: ProcScan): void {
		if (v.scope !== 'local' && v.scope !== 'result' && v.usage.written) out.sharedState = true;
		if (v.isNew && v.type.kind === 'object' && v.type.classModule) {
			const cls = this.bound.module(v.type.classModule);
			if (cls) out.creates.add(cls);
		}
	}

	private initializer(cls: BoundModule): BoundProcedure | null {
		return cls.handler('Class', 'Initialize');
	}

	private solveAsync(procs: readonly BoundProcedure[]): void {
		for (const p of procs) {
			const f = p.facts;
			const scan = this.scans.get(p) as ProcScan;
			if (
				f.dynamic ||
				f.raisesEvents ||
				scan.interfaceCall ||
				scan.mayHoldObject ||
				[...f.library].some((e) => e.async)
			) {
				this.asyncProcs.add(p);
			}
		}
		let changed = true;
		while (changed) {
			changed = false;
			for (const p of procs) {
				if (this.asyncProcs.has(p)) continue;
				const scan = this.scans.get(p) as ProcScan;
				const viaCall = [...p.facts.callees].some((c) => this.asyncProcs.has(c));
				const viaNew = [...scan.creates].some((c) => {
					const init = this.initializer(c);
					return init !== null && this.asyncProcs.has(init);
				});
				if (viaCall || viaNew) {
					this.asyncProcs.add(p);
					changed = true;
				}
			}
		}
	}

	/**
	 * ByRef parameters that can travel by value: only in a leaf procedure (no callees, no late or
	 * dynamic access, no events, no `New`, no Static locals, no value that may be an object, whose
	 * implicit default member could run code) that writes none of its ByRef
	 * parameters and touches no module or instance variable written anywhere. Then nothing can
	 * write the caller's variable while the procedure runs, so a copy reads the same. This does not
	 * use `facts.writesShared`, which misses writes through late calls, RaiseEvent arguments,
	 * Static locals and default-member Lets (pending in the semantic layer); the tests in
	 * `pipeline/byref.test.ts` pin those cases.
	 */
	private solveByValue(procs: readonly BoundProcedure[]): void {
		for (const p of procs) {
			const f = p.facts;
			const scan = this.scans.get(p) as ProcScan;
			const leaf =
				f.callees.size === 0 &&
				!f.dynamic &&
				!f.raisesEvents &&
				scan.creates.size === 0 &&
				!scan.sharedState &&
				!scan.mayHoldObject &&
				p.statics.length === 0 &&
				!p.params.some((q) => q.passing === 'ByRef' && q.usage.written);
			if (!leaf) continue;
			for (const param of p.params) {
				if (param.passing === 'ByRef' && !param.paramArray) this.byValueParams.add(param);
			}
		}
	}
}
