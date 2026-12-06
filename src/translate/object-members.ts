// The one path from a member name that comes from VBA to a JavaScript member access. A name of
// JavaScript's own machinery (`constructor`, `__proto__`, `toString`, ...) is never written as a
// bare member: it goes through the `vbMember`, `vbCall` and `vbSetMember` helpers, which answer
// only for a member the object or its class defines (else error 438).
import { isJsMachinery, isUnsafeMember } from '../bridge/names';
import { assign, call, member, str, type Expr } from '../ts/ast';

export class ObjectMembers {
	/** `helper` names a helper of the translation and records its import. */
	constructor(private readonly helper: (name: string) => Expr) {}

	/** `obj.name` read, or `vbMember(obj, 'name')` for a guarded name. */
	get(object: Expr, name: string, known = false): Expr {
		return this.guarded(name, known)
			? call(this.helper('vbMember'), [object, str(name)])
			: member(object, name);
	}

	/** `obj.name(args)`, or `vbCall(obj, 'name', args)` for a guarded name. */
	call(object: Expr, name: string, args: readonly Expr[], known = false): Expr {
		return this.guarded(name, known)
			? call(this.helper('vbCall'), [object, str(name), ...args])
			: call(member(object, name), [...args]);
	}

	/** `obj.name = value`, or `vbSetMember(obj, 'name', value)` for a guarded name. */
	set(object: Expr, name: string, value: Expr, known = false): Expr {
		return this.guarded(name, known)
			? call(this.helper('vbSetMember'), [object, str(name), value])
			: assign(member(object, name), value);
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
