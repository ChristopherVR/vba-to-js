// `Debug.Print` and `Debug.Assert` for generated code: print lists are built from parts, then laid
// out by the runtime (print zones, number spacing) and written to the session's sink.
import {
	debugAssert,
	debugPrint,
	EMPTY,
	hostClass,
	scalar,
	toBool,
	type PrintPart,
	type Value,
	type VbaObject,
	type VbaSession,
} from 'vba-interpreter/runtime';

const SEMI: PrintPart = Object.freeze({ sep: ';' as const });
const COMMA: PrintPart = Object.freeze({ sep: ',' as const });

export class DebugOutput {
	constructor(
		private readonly session: VbaSession,
		/** Told of a false `Debug.Assert`, once the session's sink has been. */
		private readonly onFalse: () => void = () => undefined,
	) {}

	readonly print = (parts: readonly PrintPart[]): void => debugPrint(this.session, parts);
	/** The `Debug` object: its one method that takes an ordinary argument, Assert. */
	readonly object = (): VbaObject =>
		hostClass<VbaSession>({
			name: 'Debug',
			members: {
				Assert: {
					params: ['BooleanCheck'],
					required: 1,
					call: (session, [check = EMPTY]) => {
						const holds = toBool(scalar(check), session);
						debugAssert(session, holds);
						if (!holds) this.onFalse();
						return EMPTY;
					},
				},
			},
		})(this.session);
	/** A value part. */
	readonly pv = (value: Value): PrintPart => ({ value });
	/** A `;` (`true`) or `,` separator. */
	readonly psep = (semicolon: boolean): PrintPart => (semicolon ? SEMI : COMMA);
	readonly pspc = (n: number): PrintPart => ({ spc: n });
	readonly ptab = (n: number | undefined): PrintPart => ({ tab: n });
}
