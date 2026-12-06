// A construct the compiler cannot lower. The pipeline reports it as a compile diagnostic of the
// module (the run then fails with a compile error naming the line), never as a silent no-op.
import type { Span } from 'vba-interpreter/lang';

export class LowerError extends Error {
	override readonly name = 'LowerError';
	constructor(
		message: string,
		readonly span: Span | null,
	) {
		super(message);
	}
}
