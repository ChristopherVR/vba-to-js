// The native calling convention of a compiled procedure, decided once per parameter so the
// procedure's prologue, its callers and its late-bound adapter (`abi/signature.ts`) agree:
// ByRef parameters travel as runtime `Ref`s unless the analysis proved them read-only; ByVal
// Integer, Long, Double and Boolean parameters travel raw; everything else as a Value.
import type { BoundProcedure, ParamSymbol } from 'vba-interpreter/semantic';
import { encodeSig, type ParamSig, type ReturnSig } from '../abi/signature';
import { checkedClass } from './checked-class';
import type { ProgramContext } from './context';
import { boundaryReprOf, type Repr } from './repr';

export class Signatures {
	constructor(private readonly program: ProgramContext) {}

	/** True when the parameter is received as a `Ref`. */
	byRef(p: ParamSymbol): boolean {
		return p.passing === 'ByRef' && !p.paramArray && !this.program.analysis.byValueParams.has(p);
	}

	/** How a by-value parameter's argument is held (ParamArray: one Variant array Value). */
	repr(p: ParamSymbol): Repr {
		return p.paramArray ? { kind: 'value', vt: 8192 } : boundaryReprOf(p.type);
	}

	/** What the procedure returns, or null for a Sub or Property Let/Set. */
	returns(proc: BoundProcedure): Repr | null {
		return proc.returnType ? boundaryReprOf(proc.returnType) : null;
	}

	encode(proc: BoundProcedure): string {
		const params: ParamSig[] = proc.params.map((p) => {
			const r = this.repr(p);
			return {
				byRef: this.byRef(p),
				checked: this.program.analysis.checkedParams.has(p),
				// Only a late-bound call gives a member a variable of another type.
				back:
					proc.module.hasMe &&
					p.type.kind === 'scalar' &&
					this.program.analysis.byValueParams.has(p),
				repr: r.kind === 'raw' ? 'raw' : 'value',
				vt: r.kind === 'array' ? 8192 : r.vt,
				...(p.paramArray ? {} : { className: checkedClass(p.type) ?? undefined }),
				optional: p.optional,
				paramArray: p.paramArray,
			};
		});
		const r = this.returns(proc);
		const returns: ReturnSig | null = r
			? { repr: r.kind === 'raw' ? 'raw' : 'value', vt: r.kind === 'array' ? 8192 : r.vt }
			: null;
		return encodeSig({ params, returns });
	}
}
