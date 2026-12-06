// Which procedures can run: VBA compiles a module when one of its procedures is first used, so a
// compile error blocks the procedures of its module and every procedure that calls into it
// (through `facts.callees`), and nothing else. The interpreter has the same rule; this copy goes
// when the gate is shared (requested from vba-interpreter/exec).
import type { VbaProgramDiagnostic } from 'vba-interpreter/exec';
import type { BoundModule, BoundProcedure, BoundProgram } from 'vba-interpreter/semantic';

export class CompileGate {
	private readonly broken = new Map<BoundModule, VbaProgramDiagnostic>();
	private readonly verdicts = new Map<BoundProcedure, VbaProgramDiagnostic | null>();

	constructor(
		private readonly program: BoundProgram,
		diagnostics: readonly VbaProgramDiagnostic[],
	) {
		for (const d of diagnostics) {
			if (d.severity !== 'error') continue;
			const m = program.module(d.module);
			if (m && !this.broken.has(m)) this.broken.set(m, d);
		}
	}

	/** The first compile error of each module that has one, by lower-cased name. */
	moduleErrors(): Map<string, VbaProgramDiagnostic> {
		return new Map([...this.broken].map(([m, d]) => [m.name.toLowerCase(), d]));
	}

	/** The compile error that keeps a procedure from running, if any. */
	blockingByName(module: string, procedure: string): VbaProgramDiagnostic | null {
		const m = this.program.module(module);
		const p = m?.procedures.find((x) => x.name.toLowerCase() === procedure.toLowerCase());
		return p ? this.blocking(p) : m ? (this.broken.get(m) ?? null) : null;
	}

	/** The compile error that keeps `p` from running: its module's, or a callee's module's. */
	blocking(p: BoundProcedure): VbaProgramDiagnostic | null {
		if (this.broken.size === 0) return null;
		const known = this.verdicts.get(p);
		if (known !== undefined) return known;
		const seen = new Set<BoundProcedure>();
		const stack = [p];
		let found: VbaProgramDiagnostic | null = null;
		while (stack.length > 0 && !found) {
			const q = stack.pop() as BoundProcedure;
			if (seen.has(q)) continue;
			seen.add(q);
			found = this.broken.get(q.module) ?? null;
			for (const c of q.facts.callees) stack.push(c);
		}
		this.verdicts.set(p, found);
		return found;
	}
}
