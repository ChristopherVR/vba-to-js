// The classes of Microsoft's scripting libraries, which the runtime has built in. A program with a
// reference to them names a class with or without its library (`As New Dictionary`).
const PROG_IDS: Readonly<Record<string, string>> = {
	dictionary: 'Scripting.Dictionary',
	filesystemobject: 'Scripting.FileSystemObject',
	regexp: 'VBScript.RegExp',
};

/** Classes only another object gives. */
const PARTS = new Set(
	(
		'textstream file files folder folders drive drives encoder ' +
		'match matches matchcollection submatches iregexp2 imatch2 imatchcollection2 isubmatches'
	).split(' '),
);

const LIBRARY = /^(?:scripting|vbscript|vbscript_regexp_(?:10|55))\./i;

const shortName = (className: string): string => className.replace(LIBRARY, '').toLowerCase();

/** What CreateObject knows a class outside the project by. */
export const progId = (className: string): string => PROG_IDS[shortName(className)] ?? className;

/** Whether the runtime has the class, so its members are looked up as VBA does. */
export const isScriptingClass = (className: string): boolean =>
	shortName(className) in PROG_IDS || PARTS.has(shortName(className));
