// The VBA error behind an exception of the JavaScript engine.
import { VbaRuntimeError } from 'vba-interpreter/runtime';

/** What each JavaScript engine says when a member of null or undefined is used. */
const NO_OBJECT =
	/^Cannot (?:read|set) propert(?:y|ies) .*?of (null|undefined)|^(null|undefined) is not an object|(?:^can't access property .*|^\S+) is (null|undefined)$/;

/**
 * An error as VBA has it. Generated code reads fields without a check, so a member of a variable
 * that is Nothing fails as a TypeError: error 91, or 424 where a Variant is Empty. Handlers do this
 * themselves; JavaScript that calls a translated procedure can, for the error's number.
 */
export function trappedError(e: unknown): unknown {
	if (!(e instanceof TypeError)) return e;
	const found = NO_OBJECT.exec(e.message);
	if (!found) return e;
	return new VbaRuntimeError((found[1] ?? found[2] ?? found[3]) === 'null' ? 91 : 424);
}
