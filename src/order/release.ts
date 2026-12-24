// The order in which a procedure that ends lets go of its variables, as Excel does it: by a hash of
// their names in 16 groups, those of one group from the last declared to the first. The rule and its
// numbers were fitted to what Excel prints for objects with a Class_Terminate (760 names), and then
// foretold the order in procedures of 47 to 300 variables.

/** Letters that count as another one, as 460 names with accents showed. */
const FOLDED: Readonly<Record<string, number>> = {};
const fold = (letters: string, code: number): void => {
	for (const c of letters) (FOLDED as Record<string, number>)[c] = code;
};
fold('àáâãäåæªÀÁÂÃÄÅÆ', 0x41);
fold('çÇ', 0x43);
fold('ðÐ', 0x44);
fold('èéêëÈÉÊË', 0x45);
fold('ƒ', 0x46);
fold('ìíîïÌÍÎÏ', 0x49);
fold('ñÑ', 0x4e);
fold('òóôõöøºÒÓÔÕÖØ', 0x4f);
fold('šŠ', 0x53);
fold('yYùúûüýÿÙÚÛÜÝŸ', 0x55);
fold('wW', 0x56);
fold('žŽ', 0x7f);
fold('œŒ', 0x8c);
fold('þÞ', 0xde);

const GROUPS = 16;

function group(name: string): number {
	let hash = 0xdeadbee;
	for (const c of name) {
		const upper = c >= 'a' && c <= 'z' ? c.toUpperCase() : c;
		hash = (Math.imul(hash, 37) + (FOLDED[c] ?? upper.charCodeAt(0))) | 0;
	}
	return ((hash >>> 0) % 65599) % GROUPS;
}

/** `variables`, in the order they are declared, in the order a procedure lets go of them. */
export function releaseOrder<T extends { readonly name: string }>(variables: readonly T[]): T[] {
	return variables
		.map((variable, i) => ({ variable, i, group: group(variable.name) }))
		.sort((a, b) => a.group - b.group || b.i - a.i)
		.map((x) => x.variable);
}
