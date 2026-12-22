// Turns an entry of VBA's library catalogue (`vba-interpreter/semantic`) into a function on
// native values: the arguments go through `toValue`, the runtime export is called with the entry's
// calling convention (the session, the Option Compare mode, the ParamArray list), and the result
// comes back through `fromValue`. Every library helper is built here, so the helpers never
// reimplement a library function the runtime has.
import * as runtime from 'vba-interpreter/runtime';
import { EMPTY, NULL_STR, type Value } from 'vba-interpreter/runtime';
import { BASIC_FUNCTIONS, LIBRARY_FUNCTIONS, type LibraryFunction } from 'vba-interpreter/semantic';
import { session } from './session';
import { MemoryFileSystem } from '../browser/index';
import { wrapRuntimeObject } from './runtime-object';
import type { Currency, LongLong, LongPtr } from './types';
import {
	codec,
	fromResult,
	fromStored,
	fromVariant,
	toValue,
	unwrapOptionalValue,
	type Variant,
} from './values';

export type RuntimeFn = (...args: unknown[]) => unknown;

const isPromise = (x: unknown): x is Promise<unknown> =>
	typeof (x as { then?: unknown } | null)?.then === 'function';

/**
 * Translated code is synchronous, so a library function that waits (a file system such as Node's
 * or OPFS, a dialog that answers later) cannot give it a value: the call fails, naming what to use
 * instead, and the work in flight is left to finish on its own.
 */
function waited(entry: LibraryFunction, pending: Promise<unknown>): never {
	pending.then(undefined, () => undefined);
	throw new Error(
		`vba-to-js/helpers: ${entry.name} waited on the host; translated code needs a synchronous ` +
			'platform and dialogs (a MemoryFileSystem from vba-to-js/browser for files). ' +
			'A compiled program (vba-to-js/compile) runs over any platform.',
	);
}

const ENTRIES = new Map(LIBRARY_FUNCTIONS.map((e) => [e.name.toLowerCase(), e]));
// A qualified key keeps both meanings of RGB available in the same module.
for (const entry of BASIC_FUNCTIONS) ENTRIES.set('basic.' + entry.name.toLowerCase(), entry);

/** The catalogue entry of a library function (`Mid$`); throws for a name it does not have. */
export function libraryEntry(name: string): LibraryFunction {
	const entry = ENTRIES.get(name.toLowerCase());
	if (!entry) throw new Error(`vba-to-js/helpers: no library function ${name}`);
	return entry;
}

/** Arguments as runtime values: an omitted optional one is `undefined`, a required Empty EMPTY. */
export function argValues(entry: LibraryFunction, args: readonly unknown[]): (Value | undefined)[] {
	const required = (i: number): boolean =>
		entry.leadingOptional ? i >= 1 && i <= entry.required : i < entry.required;
	let count = args.length;
	while (count > 0 && !entry.paramArray && !required(count - 1) && args[count - 1] === undefined)
		count--;
	return args.slice(0, count).map((a, i) => {
		if (a !== undefined) return toValue(unwrapOptionalValue(a));
		// A ParamArray (Choose, Switch) has no optional slots: what is there was passed.
		return required(i) || (entry.paramArray && i >= entry.params.length - 1) ? EMPTY : undefined;
	});
}

/** Calls the runtime export of `entry` with native arguments and returns a native result. */
function invoke(
	entry: LibraryFunction,
	fn: RuntimeFn,
	given: readonly unknown[],
	mode: number,
	typedConversion: boolean,
	variant: boolean | 'storage' | 'text',
): unknown {
	const s = session();
	// `InStr(s, "x")`: the optional Start comes first, so a call with only the required arguments
	// leaves it out.
	const args =
		entry.leadingOptional && given.length === entry.required ? [undefined, ...given] : given;
	const values = argValues(entry, args);
	let result: unknown;
	switch (entry.convention) {
		case 'conversion':
			result = fn(values[0] ?? EMPTY, s, typedConversion);
			break;
		case 'compare':
			// The module's Option Compare: Binary (0), or Text (1) for the `Text` helpers.
			while (values.length < entry.params.length) values.push(undefined);
			result = fn(...values, mode, s);
			break;
		case 'list': {
			const fixed = entry.params.length - 1;
			result = fn(...values.slice(0, fixed), values.slice(fixed), s);
			break;
		}
		case 'session':
			result = fn(s, ...values);
			break;
		case 'env':
			while (values.length < entry.params.length) values.push(undefined);
			result = fn(...values, s);
			break;
		default:
			result = fn(...values);
	}
	if (isPromise(result)) return waited(entry, result);
	// Only the built-in, synchronous scripting objects use this adapter. A platform may
	// override a ProgID with its own factory, whose existing representation stays intact.
	const named = entry.runtime === 'createObject' ? values[0] : values[1];
	if ((entry.runtime === 'createObject' || entry.runtime === 'getObject') && named?.vt === 8) {
		const key = named.v.toLowerCase();
		const v = result as Value;
		const memoryFiles =
			key === 'scripting.filesystemobject' && s.platform.files instanceof MemoryFileSystem;
		if (
			(key === 'scripting.dictionary' || key === 'vbscript.regexp' || memoryFiles) &&
			!s.objectFactories.has(key) &&
			v.vt === 9 &&
			v.v
		)
			return wrapRuntimeObject(v.v, codec, key === 'vbscript.regexp' || memoryFiles);
	}
	if (result === undefined) return undefined;
	if (variant === 'text' && result === NULL_STR) return null;
	return (variant === 'storage' ? fromStored : variant ? fromVariant : fromResult)(result as Value);
}

/**
 * A library function as a helper, typed by the caller's declaration. `mode` is the Option Compare
 * of the code calling it (0 Binary, 1 Text) for the functions that compare strings.
 */
export function lib<F>(
	name: string,
	mode = 0,
	typedConversion = false,
	variant: boolean | 'storage' | 'text' = false,
): F {
	const entry = libraryEntry(name);
	const exports = runtime as unknown as Readonly<Record<string, unknown>>;
	const fn = entry.runtime === null ? undefined : exports[entry.runtime];
	if (typeof fn !== 'function') throw new Error(`vba-to-js/helpers: ${name} has no runtime export`);
	const helper = (...args: unknown[]): unknown =>
		invoke(entry, fn as RuntimeFn, args, mode, typedConversion, variant);
	Object.defineProperty(helper, 'name', { value: name.replace('$', 'S') });
	return helper as F;
}

type TextFunction = 'InStr' | 'InStrB' | 'InStrRev' | 'Replace' | 'Split' | 'StrComp' | 'Filter';

/**
 * The string-comparing library functions (`InStr`, `Replace`, `StrComp`, `Filter`, ...) as an
 * `Option Compare Text` module calls them: an omitted Compare argument means text comparison.
 */
export const Text = Object.fromEntries(
	LIBRARY_FUNCTIONS.filter((e) => e.convention === 'compare' && e.runtime !== null).map((e) => [
		e.name,
		lib<(...args: unknown[]) => unknown>(e.name, 1),
	]),
) as Readonly<Record<TextFunction, (...args: unknown[]) => any>>;

/** These procedures can return several numeric subtypes, depending on the arguments. */
export const VariantMath = {
	CVar: lib<RuntimeFn>('CVar', 0, false, true),
	CDec: lib<(value: Variant) => Variant>('CDec', 0, false, true),
	CCur: lib<(value: Variant) => Currency>('CCur', 0, false, 'storage'),
	CLngLng: lib<(value: Variant) => LongLong>('CLngLng', 0, false, 'storage'),
	CLngPtr: lib<(value: Variant) => LongPtr>('CLngPtr', 0, false, 'storage'),
	Abs: lib<(value: Variant) => Variant>('Abs', 0, false, true),
	Int: lib<(value: Variant) => Variant>('Int', 0, false, true),
	Fix: lib<(value: Variant) => Variant>('Fix', 0, false, true),
	Round: lib<RuntimeFn>('Round', 0, false, true),
	IIf: lib<RuntimeFn>('IIf', 0, false, true),
	Choose: lib<RuntimeFn>('Choose', 0, false, true),
	Switch: lib<RuntimeFn>('Switch', 0, false, true),
};
