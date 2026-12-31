// The one path from a member name that comes from VBA to a JavaScript member access. A name of
// JavaScript's own machinery (`constructor`, `__proto__`, `toString`, ...) is never written as a
// bare member: it goes through the `vbMember`, `vbCall` and `vbSetMember` helpers, which answer
// only for a member the object or its class defines (else error 438).
import { isJsMachinery, isUnsafeMember } from '../bridge/names';
import type { WaitTags } from './async/tags';
import { assign, call, member, present, str, type Expr } from '../ts/ast';

export class ObjectMembers {
	/** `helper` names a helper of the translation and records its import. */
	constructor(
		private readonly helper: (name: string) => Expr,
		/** Notes the members that may wait, in an asynchronous translation. */
		private readonly waits?: WaitTags,
	) {}

	/**
	 * `obj.name` read, or `vbMember(obj, 'name')` for a guarded name. A name that VBA has in
	 * brackets (`[A1]`, which Excel evaluates) is `obj['name']`, and comes back with them.
	 */
	get(object: Expr, name: string, known = false, quoted = false): Expr {
		if (this.guarded(name, known)) return call(this.helper('vbMember'), [object, str(name)]);
		const plain = member(present(object), name);
		const out: Expr = quoted && plain.kind === 'member' ? { ...plain, quoted } : plain;
		return this.noted(out, object, name, known);
	}

	/** `obj.name(args)`, or `vbCall(obj, 'name', args)` for a guarded name. */
	call(object: Expr, name: string, args: readonly Expr[], known = false): Expr {
		return this.guarded(name, known)
			? call(this.helper('vbCall'), [object, str(name), ...args])
			: this.noted(call(member(present(object), name), [...args]), object, name, known);
	}

	/** `obj.name = value`, or `vbSetMember(obj, 'name', value)` for a guarded name. */
	set(object: Expr, name: string, value: Expr, known = false): Expr {
		return this.guarded(name, known)
			? call(this.helper('vbSetMember'), [object, str(name), value])
			: assign(this.noted(member(present(object), name), object, name, known), value);
	}

	private noted(out: Expr, object: Expr, name: string, known: boolean): Expr {
		if (!known) this.waits?.member(out, object, name);
		return out;
	}

	/**
	 * Whether `obj.name` must go through the guarded helpers: a name of JavaScript's own machinery
	 * (see `UNSAFE_MEMBERS`), in any case for an object known only at run time (a host object may
	 * look names up without case), spelled exactly for a member the project declares (`known`).
	 */
	private guarded(name: string, known: boolean): boolean {
		return known ? isJsMachinery(name) : isUnsafeMember(name);
	}
}
