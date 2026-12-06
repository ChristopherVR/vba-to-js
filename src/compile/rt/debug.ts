// `Debug.Print` and `Debug.Assert` for generated code: print lists are built from parts, then laid
// out by the runtime (print zones, number spacing) and written to the session's sink.
import {
	debugAssert,
	debugPrint,
	type PrintPart,
	type Value,
	type VbaSession,
} from 'vba-interpreter/runtime';

const SEMI: PrintPart = Object.freeze({ sep: ';' as const });
const COMMA: PrintPart = Object.freeze({ sep: ',' as const });

export class DebugOutput {
	constructor(private readonly session: VbaSession) {}

	readonly print = (parts: readonly PrintPart[]): void => debugPrint(this.session, parts);
	readonly assert = (ok: boolean): void => debugAssert(this.session, ok);
	/** A value part. */
	readonly pv = (value: Value): PrintPart => ({ value });
	/** A `;` (`true`) or `,` separator. */
	readonly psep = (semicolon: boolean): PrintPart => (semicolon ? SEMI : COMMA);
	readonly pspc = (n: number): PrintPart => ({ spc: n });
	readonly ptab = (n: number | undefined): PrintPart => ({ tab: n });
}
