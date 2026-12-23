// Values held while something runs that may drop them, where only the value says that code will run:
// an index or a value to store that is an object has its default member read. What the lowering can
// tell is held by the statement instead (`pins.ts`).
import { isHeld, release, retain, type MaybePromise, type Value } from 'vba-interpreter/runtime';
import { isP } from './promise';

/** Holds `list` while `work` runs, and until its Promise settles. */
export function whileAllHeld<T>(
	list: Iterable<Value | null | undefined>,
	work: () => MaybePromise<T>,
): MaybePromise<T> {
	const held: Value[] = [];
	for (const v of list) {
		if (!v || !isHeld(v)) continue;
		retain(v);
		held.push(v);
	}
	const end = (): void => {
		for (const v of held) release(v);
	};
	let r: MaybePromise<T>;
	try {
		r = work();
	} catch (e) {
		end();
		throw e;
	}
	if (isP(r)) return r.finally(end);
	end();
	return r;
}
