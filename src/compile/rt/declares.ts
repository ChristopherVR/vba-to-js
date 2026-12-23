// Calls of `Declare`d procedures. No DLL is ever loaded: the host may give a function of its own
// for one (`VbaPlatform.declares`), called with the arguments as the declaration types them; any
// other raises error 445.
import {
	EMPTY,
	given,
	letAs,
	resolveDefaultMaybe,
	tempRef,
	VbaRuntimeError,
	type Awaits,
	type MaybePromise,
	type Ref,
	type Value,
	type VbaDeclare,
	type VbaSession,
} from 'vba-interpreter/runtime';
import { findDeclare } from '../abi/declare-key';
import { isRef, type LateArg, type LateNamed } from './adapt';
import { checkedResult } from './declare-result';
import { isP } from './promise';

interface Param {
	readonly name: string;
	/** The declared scalar type, or null (`As Any`, an object, a record). */
	readonly vt: number | null;
	readonly byVal: boolean;
	readonly optional: boolean;
	readonly paramArray: boolean;
}

/** A `Declare` statement as generated code registers it. */
export interface Declared {
	readonly name: string;
	readonly host: VbaDeclare | undefined;
	/** The declared result: a scalar type, null for another one, undefined for a Sub. */
	readonly returns: number | null | undefined;
	readonly params: readonly Param[];
}

const then = <T, R>(x: MaybePromise<T>, f: (v: T) => MaybePromise<R>): MaybePromise<R> =>
	isP(x) ? x.then(f) : f(x);

export class Declares {
	constructor(
		private readonly session: VbaSession,
		private readonly awaits: Awaits,
	) {}

	/** `flat`: name, scalar type, ByVal, Optional and ParamArray of each parameter in turn. */
	readonly defDll = (
		name: string,
		lib: string,
		entry: string,
		returns: number | null | undefined,
		flat: readonly unknown[],
	): Declared => {
		const params: Param[] = [];
		for (let i = 0; i + 4 < flat.length; i += 5)
			params.push({
				name: String(flat[i]),
				vt: flat[i + 1] as number | null,
				byVal: flat[i + 2] === true,
				optional: flat[i + 3] === true,
				paramArray: flat[i + 4] === true,
			});
		const host = findDeclare(this.session.platform.declares, lib, entry);
		return { name, host, returns, params };
	};

	readonly dll = (
		d: Declared,
		args: readonly LateArg[],
		named?: LateNamed,
	): MaybePromise<Value> => {
		const { host, returns } = d;
		if (!host)
			throw new VbaRuntimeError(445, `Calling the DLL procedure ${d.name} (Declare) is refused`);
		return then(this.place(d.params, args, named), (refs) =>
			then(host(refs, this.session), (r): MaybePromise<Value> => {
				if (returns === undefined) return EMPTY;
				return this.convert(returns, checkedResult(r ?? EMPTY));
			}),
		);
	};

	/** The references the host gets: one per parameter, then those of a ParamArray. */
	private place(
		params: readonly Param[],
		args: readonly LateArg[],
		named: LateNamed | undefined,
	): MaybePromise<Ref[]> {
		const rest = params.at(-1)?.paramArray === true;
		const fixed = rest ? params.length - 1 : params.length;
		if (args.length > fixed && !rest) throw new VbaRuntimeError(450);
		const list: (LateArg | null)[] = args.map((a) => (isRef(a) || given(a) ? a : null));
		while (list.length < fixed) list.push(null);
		for (const [name, a] of named ?? []) {
			const i = params.findIndex((p) => p.name.toLowerCase() === name);
			if (i < 0 || i >= fixed || list[i]) throw new VbaRuntimeError(448);
			list[i] = a;
		}
		const out = list.map((a, i): MaybePromise<Ref> => {
			const p = i < fixed ? params[i] : undefined;
			if (a) return this.passed(p, isRef(a) ? a : tempRef(a));
			if (!p?.optional) throw new VbaRuntimeError(449);
			return tempRef(EMPTY);
		});
		return out.some(isP) ? Promise.all(out) : (out as Ref[]);
	}

	/**
	 * A variable of the declared type goes ByRef as itself, and so does a String variable passed
	 * ByVal: a DLL gets the address of its buffer and writes there. Anything else is a converted copy.
	 */
	private passed(p: Param | undefined, ref: Ref): MaybePromise<Ref> {
		if (!p) return ref;
		const v = ref.get();
		if ((p.vt === null || p.vt === v.vt) && (!p.byVal || v.vt === 8)) return ref;
		return then(this.convert(p.vt, v), tempRef);
	}

	private convert(vt: number | null, v: Value): MaybePromise<Value> {
		if (vt === null) return v;
		return then(resolveDefaultMaybe(v, 0, this.awaits), (s) => letAs(vt, s, this.session));
	}
}
