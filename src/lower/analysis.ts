// Whole-program facts lowering needs beyond the semantic layer's per-procedure facts:
// - which procedures must be `async` (they can reach a host call, an asynchronous library
//   function, an event, a late-bound interface call or a class whose Class_Initialize is async);
// - which ByRef parameters can travel by value (never written in the callee, and the callee
//   cannot reach shared state that could alias the argument);
// - which class modules are implemented by others (calls through them stay late-bound).
// Every fact is a fixpoint over `facts.callees`, so the cost is linear in calls times rounds.
import { forEachChild } from 'vba-interpreter/lang';
import type {
	BoundModule,
	BoundProcedure,
	BoundProgram,
	ParamSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';

type AnyNode = Parameters<typeof forEachChild>[0];

interface ProcScan {
	/** Class modules this procedure instantiates (`New C`, `As New C` variables it touches). */
	readonly creates: Set<BoundModule>;
	/** Touches a module, Static or instance variable that some code writes. */
	sharedState: boolean;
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
		const out: ProcScan = { creates: new Set(), sharedState: false, interfaceCall: false };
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

	/** A procedure that may write shared state (directly, through a host, or through a callee). */
	private solveByValue(procs: readonly BoundProcedure[]): void {
		const shared = new Set<BoundProcedure>();
		for (const p of procs) {
			const scan = this.scans.get(p) as ProcScan;
			if (scan.sharedState || p.facts.dynamic || p.facts.raisesEvents || scan.creates.size > 0) {
				shared.add(p);
			}
		}
		let changed = true;
		while (changed) {
			changed = false;
			for (const p of procs) {
				if (shared.has(p)) continue;
				if ([...p.facts.callees].some((c) => shared.has(c))) {
					shared.add(p);
					changed = true;
				}
			}
		}
		for (const p of procs) {
			if (shared.has(p)) continue;
			for (const param of p.params) {
				if (param.passing === 'ByRef' && !param.paramArray && !param.usage.written) {
					this.byValueParams.add(param);
				}
			}
		}
	}
}
