// Which library functions can answer with an object. Every other library result is a simple value,
// so an operator or condition reading it needs no default-member resolution (and no await).
// To be replaced by a flag on the shared library catalogue (requested from the semantic layer).
import type { LibraryFunction } from 'vba-interpreter/semantic';

const OBJECT_RESULTS: ReadonlySet<string> = new Set([
	'callbyname',
	'choose',
	'createobject',
	'getobject',
	'iif',
	'switch',
]);

/** True when a call of `entry` may give an object. */
export const mayReturnObject = (entry: LibraryFunction): boolean =>
	OBJECT_RESULTS.has(entry.name.toLowerCase());
