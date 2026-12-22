// The runtime's library functions read an object argument's default member synchronously. A
// compiled class or an asynchronous host may answer with a Promise, so it is asked here first,
// once, and the function gets a stand-in that repeats the answer: what each function reads, and
// the error it raises, stay its own.
import {
	VbaArray,
	VT,
	vArr,
	type MaybePromise,
	type NamedArgs,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { isLateTarget } from './adapt';
import { isP } from './promise';

/** Functions that look at an object itself, or pass it on, and never read its default member. */
const UNREAD: ReadonlySet<string> = new Set([
	'callbyname',
	'createobject',
	'ismissing',
	'isobject',
	'typename',
]);
const MAX_DEPTH = 16;

/** Members of the runtime's own objects that read their arguments, as `class.member`. */
const MEMBERS: ReadonlySet<string> = new Set([
	'collection.',
	'collection.item',
	'collection.remove',
	'debug.assert',
	'err.raise',
]);

function readsDefault(name: string, index: number): boolean {
	// Collection.Add keeps its first argument, the item, as the object it is.
	if (name.includes('.')) return name === 'collection.add' ? index > 0 : MEMBERS.has(name);
	if (name === 'iif' || name === 'choose') return index === 0;
	if (name === 'switch') return index % 2 === 0;
	return !UNREAD.has(name);
}

const isObject = (v: unknown): v is Value & { readonly vt: 9; readonly v: VbaObject } => {
	const value = v as Value | null | undefined;
	return typeof value === 'object' && value?.vt === 9 && value.v !== null;
};
const isArray = (v: unknown): v is Value & { readonly vt: 8192; readonly v: VbaArray } =>
	(v as Value | null | undefined)?.vt === 8192;
const mayWait = (o: VbaObject): boolean => o.async === true || isLateTarget(o);

/**
 * The arguments of library function `name` (lower case) with the default members it will read
 * answered; the same list, synchronously, when no object in it can answer later. A ParamArray
 * arrives as a list of its own at the end.
 */
export function settleArguments(
	name: string,
	args: readonly unknown[],
	offset = 0,
): MaybePromise<readonly unknown[]> {
	const waits = (v: unknown, i: number): boolean => {
		if (Array.isArray(v)) return v.some((item, n) => waits(item, i + n));
		// Join and Filter read each element of an array.
		if (isArray(v))
			return (name === 'join' || name === 'filter') && v.v.values().some((x) => waits(x, i));
		return isObject(v) && mayWait(v.v) && readsDefault(name, i + offset);
	};
	if (!args.some(waits)) return args;
	const out = [...args];
	const from = (start: number): MaybePromise<readonly unknown[]> => {
		for (let i = start; i < out.length; i++) {
			const v = out[i];
			if (!waits(v, i)) continue;
			const r: MaybePromise<unknown> = Array.isArray(v)
				? settleArguments(name, v, i + offset)
				: isArray(v)
					? settledArray(name, v.v)
					: answered(v as Value);
			if (isP(r))
				return r.then((settled) => {
					out[i] = settled;
					return from(i + 1);
				});
			out[i] = r;
		}
		return out;
	};
	return from(0);
}

function settledArray(name: string, a: VbaArray): MaybePromise<Value> {
	const like = (values: readonly unknown[]): Value => {
		const copy = new VbaArray(VT.Variant, a.bounds);
		values.forEach((v, i) => (copy.data[i] = v as Value));
		return vArr(copy);
	};
	const values = settleArguments(name, a.values());
	return isP(values) ? values.then(like) : like(values);
}

/** The runtime's own objects (Collection, Err, Debug) by the class name `MEMBERS` gives them. */
const OWN = new WeakMap<VbaObject, string>();

/** Marks one of the runtime's own objects, whose members read their arguments synchronously. */
export function ownObject(o: VbaObject, className: string): VbaObject {
	OWN.set(o, className);
	return o;
}

export interface MemberArguments {
	readonly args: readonly Value[];
	readonly named: NamedArgs | undefined;
}

/** `settleArguments` for a member call; any object but the runtime's own reads for itself. */
export function settleMember(
	o: VbaObject,
	member: string,
	args: readonly Value[],
	named: NamedArgs | undefined,
): MaybePromise<MemberArguments> {
	const owner = OWN.get(o);
	if (owner === undefined) return { args, named };
	const name = `${owner}.${member.toLowerCase()}`;
	const keys = named ? [...named.keys()] : [];
	const rest = keys.filter((k) => k !== 'item');
	const read = (list: readonly unknown[]): MemberArguments => {
		const [positional, values] = list as [Value[], Value[]];
		const settled = named && new Map(named);
		rest.forEach((k, i) => settled?.set(k, values[i] as Value));
		return { args: positional, named: settled };
	};
	// Named arguments count from 1: only Add's Item, left out above, stays an object.
	const positional = settleArguments(name, args);
	const values = settleArguments(
		name,
		rest.map((k) => named?.get(k)),
		1,
	);
	return isP(positional) || isP(values)
		? Promise.all([positional, values]).then(read)
		: read([positional, values]);
}

/** `v` with its default member read: an object that repeats the value or the error it gave. */
function answered(v: Value, depth = 0): MaybePromise<Value> {
	if (!isObject(v) || depth > MAX_DEPTH) return v;
	const o = v.v;
	const failed = (error: unknown): Value =>
		repeating(o, () => {
			throw error;
		});
	const given = (r: Value): MaybePromise<Value> => {
		const next = answered(r, depth + 1);
		return isP(next) ? next.then((value) => repeating(o, () => value)) : repeating(o, () => next);
	};
	try {
		const r = o.get('', []);
		return isP(r) ? r.then(given).catch(failed) : given(r);
	} catch (error) {
		return failed(error);
	}
}

function repeating(o: VbaObject, answer: () => Value): Value {
	const stand: VbaObject = {
		typeName: () => o.typeName(),
		get: (name, args, named) =>
			name === '' && args.length === 0 ? answer() : o.get(name, args, named),
		let: (name, args, value) => o.let(name, args, value),
		set: (name, args, value) => o.set(name, args, value),
		call: (name, args, named) => o.call(name, args, named),
		identity: () => o.identity?.() ?? o,
	};
	return { vt: 9, v: stand };
}
