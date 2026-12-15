// The string statements: `Mid(s, start[, n]) = r`, `LSet s = r` and `RSet s = r`. Each returns the
// new String Value the generated code stores back into the target.
import {
	alignString,
	midAssign,
	midBAssign,
	type Value,
	type VbaSession,
} from 'vba-interpreter/runtime';

export class StringStatements {
	constructor(private readonly session: VbaSession) {}

	readonly midSet = (target: Value, start: Value, length: Value | undefined, r: Value): Value =>
		midAssign(target, start, length, r, this.session);

	readonly midBSet = (target: Value, start: Value, length: Value | undefined, r: Value): Value =>
		midBAssign(target, start, length, r, this.session);

	/** `LSet`: left-aligned in the target's current length, padded with spaces or cut. */
	readonly lset = (target: Value, r: Value): Value => alignString(target, r, 'left', this.session);

	/** `RSet`: right-aligned; a longer value keeps its leftmost characters. */
	readonly rset = (target: Value, r: Value): Value => alignString(target, r, 'right', this.session);
}
