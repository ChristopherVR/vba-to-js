// The VBA error behind an exception of the JavaScript engine.
import { VbaRuntimeError } from 'vba-interpreter/runtime';

/** What each JavaScript engine says when a member of null or undefined is used. */
const NO_OBJECT =
	/^Cannot (?:read|set) propert(?:y|ies) .*?of (null|undefined)|^(null|undefined) is not an object|(?:^can't access property .*|^\S+) is (null|undefined)$/;

/**
 * An error as VBA has it. Generated code reads fields without a check, so a member of a variable
 * that is Nothing fails as a TypeError: error 91, or 424 where a Variant is Empty. Handlers do this
 * themselves, and so do `exact` members; JavaScript that calls a translated procedure can, for the
 * error's number.
 */
export function trappedError(e: unknown): unknown {
	if (!(e instanceof TypeError)) return e;
	const found = NO_OBJECT.exec(e.message);
	if (!found) return e;
	return new VbaRuntimeError((found[1] ?? found[2] ?? found[3]) === 'null' ? 91 : 424);
}

/** `run`, with an error as VBA has it, a rejection included. */
function trapping(run: Function): (this: unknown, ...args: unknown[]) => unknown {
	return function (...args) {
		const failed = (e: unknown): never => {
			throw trappedError(e);
		};
		try {
			const result: unknown = Reflect.apply(run, this, args);
			return result instanceof Promise ? result.catch(failed) : result;
		} catch (e) {
			return failed(e);
		}
	};
}

/** Makes the members a class declares raise VBA's errors. */
export function trapMembers(prototype: object): void {
	for (const [name, member] of Object.entries(Object.getOwnPropertyDescriptors(prototype))) {
		if (name === 'constructor') continue;
		for (const part of ['value', 'get', 'set'] as const) {
			const run: unknown = member[part];
			if (typeof run === 'function') member[part] = trapping(run) as never;
		}
		Object.defineProperty(prototype, name, member);
	}
}
