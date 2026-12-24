// Lines a support procedure gets only in a program that has the values they are for: a BigInt past
// 28 digits is an array, and a match with its position is a Dictionary, which the procedures that
// take a value of any kind must not read as one.
import type { SupportProcedure } from './support-procedure';

interface Refinement {
	/** The program has such values when it uses this procedure. */
	readonly when: string;
	readonly procedure: string;
	readonly uses: readonly string[];
	/** What follows the procedure's declaration (and its `Dim` lines). */
	readonly lines: readonly string[];
}

const REFINEMENTS: readonly Refinement[] = [
	{
		when: 'BigPack',
		procedure: 'ToText',
		uses: ['IsBig', 'BigText'],
		lines: [
			'\tIf IsBig(value) Then',
			'\t\tToText = BigText(value)',
			'\t\tExit Function',
			'\tEnd If',
		],
	},
	{
		when: 'BigPack',
		procedure: 'TypeOfValue',
		uses: ['IsBig'],
		lines: [
			'\tIf IsBig(value) Then',
			'\t\tTypeOfValue = "bigint"',
			'\t\tExit Function',
			'\tEnd If',
		],
	},
	{
		when: 'BigPack',
		procedure: 'SameValue',
		uses: ['IsBig', 'BigSame'],
		lines: [
			'\tIf IsBig(a) Or IsBig(b) Then',
			'\t\tSameValue = BigSame(a, b)',
			'\t\tExit Function',
			'\tEnd If',
		],
	},
	{
		when: 'BigPack',
		procedure: 'JsonText',
		uses: ['IsBig'],
		lines: ['\tIf IsBig(value) Then Err.Raise 5, , "A BigInt cannot be written as JSON"'],
	},
	...['ToText', 'JsonText'].map((procedure) => ({
		when: 'NewMatch',
		procedure,
		uses: ['IsMatch', 'MatchItems'],
		lines: ['\tIf IsMatch(value) Then value = MatchItems(value)'],
	})),
	{
		when: 'NewMatch',
		procedure: 'Length',
		uses: ['IsMatch'],
		lines: [
			'\tIf IsMatch(value) Then',
			'\t\tLength = value("length")',
			'\t\tExit Function',
			'\tEnd If',
		],
	},
];

const uses = (r: Refinement, used: ReadonlySet<string>): boolean =>
	used.has(r.when) && used.has(r.procedure);

/** What the refinements of the procedures used so far call besides. */
export const refinementUses = (used: ReadonlySet<string>): string[] =>
	REFINEMENTS.filter((r) => uses(r, used)).flatMap((r) => r.uses);

/** A procedure with the lines the program needs in it. */
export function refined(
	name: string,
	procedure: SupportProcedure,
	used: ReadonlySet<string>,
): SupportProcedure {
	const added = REFINEMENTS.filter((r) => r.procedure === name && uses(r, used));
	if (!added.length) return procedure;
	const { lines } = procedure;
	const start = lines.findIndex((l) => l.startsWith('Public '));
	let at = start + 1;
	while (lines[at]?.startsWith('\tDim ')) at++;
	return {
		...procedure,
		lines: [...lines.slice(0, at), ...added.flatMap((r) => r.lines), ...lines.slice(at)],
	};
}
