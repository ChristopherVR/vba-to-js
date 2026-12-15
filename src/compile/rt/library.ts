// The VBA library as generated code calls it: one function per catalogue entry, keyed by
// `libraryKey`, with the entry's calling convention applied here so generated code passes only the
// VBA arguments (for `compare` functions the module's Option Compare Text flag first, for the C*
// `conversion` functions a trailing typed flag).
import * as runtime from 'vba-interpreter/runtime';
import type { Value, VbaSession } from 'vba-interpreter/runtime';
import { BASIC_FUNCTIONS, LIBRARY_FUNCTIONS } from 'vba-interpreter/semantic';
import { libraryKey } from '../abi/library-key';

type Fn = (...args: unknown[]) => unknown;

export function createLibrary(session: VbaSession): Readonly<Record<string, Fn>> {
	const exports = runtime as unknown as Readonly<Record<string, unknown>>;
	const table: Record<string, Fn> = Object.create(null) as Record<string, Fn>;
	for (const entry of [...LIBRARY_FUNCTIONS, ...BASIC_FUNCTIONS]) {
		if (entry.runtime === null || entry.convention === 'special') continue;
		const fn = exports[entry.runtime];
		if (typeof fn !== 'function') continue;
		const f = fn as Fn;
		const key = libraryKey(entry.runtime);
		switch (entry.convention) {
			case 'conversion':
				// Generated code adds `true` after the argument when it is typed.
				table[key] = (v, typed) => f(v, session, typed === true);
				break;
			case 'env':
			case 'list':
				table[key] = (...a) => f(...a, session);
				break;
			case 'compare':
				table[key] = (text, ...a) => f(...a, text ? 1 : 0, session);
				break;
			case 'session':
				table[key] = (...a) => f(session, ...a);
				break;
			default:
				table[key] = f;
		}
	}
	table[libraryKey('error')] = (n?: unknown) =>
		runtime.error(n === undefined ? runtime.vLng(session.err.number) : (n as Value), session);
	return Object.freeze(table);
}
