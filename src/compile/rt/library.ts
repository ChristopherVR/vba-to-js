// The VBA library as generated code calls it: one function per catalogue entry, keyed by
// `libraryKey`, with the entry's calling convention applied here so generated code passes only the
// VBA arguments (for `compare` functions the module's Option Compare Text flag first, for the C*
// `conversion` functions a trailing typed flag, a ParamArray's arguments as one list at the end).
// A name of the library that can be assigned (`Date = d`) has its setter in the table too.
import * as runtime from 'vba-interpreter/runtime';
import type { Awaits, Value, VbaSession } from 'vba-interpreter/runtime';
import { BASIC_FUNCTIONS, LIBRARY_FUNCTIONS, type LibraryFunction } from 'vba-interpreter/semantic';
import { libraryKey } from '../abi/library-key';
import { settleArguments } from './library-arguments';
import { isP } from './promise';
import { yieldToHost } from './yield-to-host';

type Fn = (...args: unknown[]) => unknown;
type Given = readonly (Value | undefined)[];

/** `run` once the default members the arguments of `entry` give it to read are answered. */
function settled(entry: LibraryFunction, run: Fn, awaits?: Awaits): Fn {
	const { name } = entry;
	if (!entry.paramArray)
		return (...a) => {
			const given = settleArguments(name, a as Given, 0, awaits);
			return isP(given) ? given.then((list) => run(...list)) : run(...given);
		};
	return (...a) => {
		const fixed = settleArguments(name, a.slice(0, -1) as Given, 0, awaits);
		const rest = settleArguments(name, a.at(-1) as Given, a.length - 1, awaits);
		return isP(fixed) || isP(rest)
			? Promise.all([fixed, rest]).then(([f, r]) => run(...f, r))
			: run(...fixed, rest);
	};
}

export function createLibrary(session: VbaSession, awaits?: Awaits): Readonly<Record<string, Fn>> {
	const answered = (entry: LibraryFunction, run: Fn): Fn => settled(entry, run, awaits);
	const exports = runtime as unknown as Readonly<Record<string, unknown>>;
	const table: Record<string, Fn> = Object.create(null) as Record<string, Fn>;
	for (const entry of [...LIBRARY_FUNCTIONS, ...BASIC_FUNCTIONS]) {
		const setter = entry.setter ? exports[entry.setter] : undefined;
		if (entry.setter && typeof setter === 'function')
			table[libraryKey(entry.setter)] = (v) => (setter as Fn)(session, v);
		if (entry.runtime === null || entry.convention === 'special') continue;
		const fn = exports[entry.runtime];
		if (typeof fn !== 'function') continue;
		const f = fn as Fn;
		const key = libraryKey(entry.runtime);
		switch (entry.convention) {
			case 'conversion':
				// Generated code adds `true` after the argument when it is typed.
				table[key] = answered(entry, (v, typed) => f(v, session, typed === true));
				break;
			case 'env':
			case 'list':
				table[key] = answered(entry, (...a) => f(...a, session));
				break;
			case 'compare':
				table[key] = (text, ...rest) =>
					answered(entry, (...a) => f(...a, text ? 1 : 0, session))(...rest);
				break;
			case 'session':
				table[key] = answered(entry, (...a) => f(session, ...a));
				break;
			default:
				table[key] = answered(entry, f);
		}
	}
	table[libraryKey('doEvents')] = () => yieldToHost().then(() => runtime.vInt(0));
	table[libraryKey('error')] = (n?: unknown) =>
		runtime.error(n === undefined ? runtime.vLng(session.err.number) : (n as Value), session);
	table[libraryKey('basicDimArray')] = (upper, base) =>
		runtime.basicDimArray(upper as Value[], session, base as 0 | 1);
	return Object.freeze(table);
}
