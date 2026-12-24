// Reading an object's default member where it may answer with a Promise. Asynchronous translated
// code reads the default members of a helper's arguments first, in order, once all of them are
// evaluated (`vbAdd(...(await readValues(a, b)))`), so the helper itself meets no object.
import { VbaRuntimeError, VT, noMember } from 'vba-interpreter/runtime';
import { DEFAULT_GET } from '../bridge/names';
import { arrayStore } from './array-store';
import { copyArray } from './arrays';
import { defaultNames, dispatchName, find, read } from './lookup';
import { isPart } from './objects';
import { runtimeObject } from './runtime-object';
import { fromVariant, toValue, typedResult, type Variant } from './values';

/** How many default members deep a value is read before error 443, as in the runtime. */
const MAX_DEFAULT_DEPTH = 16;

/** Whether `x` is an object reference: not a value, an array or a part of a Print list. */
const isReference = (x: unknown): boolean =>
	x === null ||
	((typeof x === 'object' || typeof x === 'function') && !isPart(x) && toValue(x).vt === 9);

/** The default member of `target`, read once (error 438 without one, 450 when it needs arguments). */
export async function readDefaultAsync(target: object): Promise<Variant> {
	const bridge = runtimeObject(target);
	if (bridge) return await bridge.invoke('get', '', []);
	const key = dispatchName(target, DEFAULT_GET);
	const name = find(target, defaultNames(target, DEFAULT_GET)) ?? noMember('');
	const member: unknown = await read(target, name);
	if (typeof member !== 'function') return typed(target, name, member);
	if (member.length > 0) throw new VbaRuntimeError(key ? 449 : 450);
	return typed(target, name, await Reflect.apply(member, target, []));
}

/** What the member gave, a number with the type it is declared with. */
const typed = (target: object, name: string, value: unknown): Variant =>
	fromVariant(toValue(typedResult(target, name, value)));

/** The simple value of `x`: an object's default member, and its own in turn; 91 for Nothing. */
export async function readValue(x: Variant): Promise<Variant> {
	const value = await readOperand(x);
	if (value === null) throw new VbaRuntimeError(91);
	return value;
}

/** The same for a Variant an operator takes: Nothing stays as it is, which the operator refuses. */
export async function readOperand(x: Variant): Promise<Variant> {
	let current: unknown = await x;
	for (let depth = 0; isReference(current); depth++) {
		if (current === null) return current;
		if (depth >= MAX_DEFAULT_DEPTH) throw new VbaRuntimeError(443);
		current = await readDefaultAsync(current as object);
	}
	return current;
}

/** The simple values of a helper's arguments, read in order. */
export async function readValues<T extends unknown[]>(
	...args: T
): Promise<{ [K in keyof T]: Variant }> {
	const out: unknown[] = [];
	for (const x of args) out.push(await readOperand(x));
	return out as { [K in keyof T]: Variant };
}

/** The arguments with the ones at `positions` read as {@link readValue} reads them. */
export async function readValuesAt<T extends unknown[]>(
	positions: readonly number[],
	...args: T
): Promise<{ [K in keyof T]: Variant }> {
	const out: unknown[] = [];
	for (const [i, x] of args.entries()) out.push(positions.includes(i) ? await readValue(x) : x);
	return out as { [K in keyof T]: Variant };
}

/** The array with the objects in it replaced by their values, for `Join` and `Filter`. */
export async function readItems(x: Variant): Promise<Variant> {
	const source = await x;
	const held = arrayStore(source);
	if (!held?.data.some((v) => v.vt === VT.Object) || held.elemVt !== VT.Variant) return source;
	const values = copyArray(source);
	const { data } = arrayStore(values) as typeof held;
	for (const [i, v] of data.entries())
		if (v.vt === VT.Object) data[i] = toValue(await readValue(fromVariant(v)));
	return values;
}

/** Errors that mean an object has no default member to read. */
const WITHOUT_DEFAULT = new Set([438, 443, 449, 450]);

/** What `IsEmpty`, `VarType` and the like look at: an object without a default member stays one. */
export async function inspectValue(x: Variant): Promise<Variant> {
	x = await x;
	if (x === null) return x;
	try {
		return await readValue(x);
	} catch (e) {
		if (e instanceof VbaRuntimeError && WITHOUT_DEFAULT.has(e.number)) return x;
		throw e;
	}
}
