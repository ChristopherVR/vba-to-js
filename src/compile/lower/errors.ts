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

/** The span of a const or enum member, for errors lowering it. */
export const spanOfConst = (c: {
	readonly kind: string;
	readonly declaration?: { readonly span: Span };
	readonly value: { readonly span: Span } | null;
}): Span | null => c.declaration?.span ?? c.value?.span ?? null;

/**
 * Runs `fn`, giving a `LowerError` raised without a location the span of the construct being
 * lowered (the innermost caller that knows one wins), so every diagnostic names its line.
 */
export function locate<T>(span: Span | null, fn: () => T): T {
	try {
		return fn();
	} catch (e) {
		if (e instanceof LowerError && e.span === null && span !== null) {
			throw new LowerError(e.message, span);
		}
		throw e;
	}
}
