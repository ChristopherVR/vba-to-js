// Lines a support procedure gets only in a program that has the values they are for: a BigInt past
// 28 digits is an array, and a match with its position is a Dictionary, which the procedures that
// take a value of any kind must not read as one.
import type { SupportProcedure } from './support-procedure';

interface Refinement {
	/** The program has such values when it uses this procedure. */
	readonly when: string;
	/** Only for a program that asks for the type of a value itself. */
	readonly asked?: boolean;
	readonly procedure: string;
	readonly uses: readonly string[];
	/** What follows the procedure's declaration (and its `Dim` lines). */
	readonly lines: readonly string[];
}

const REFINEMENTS: readonly Refinement[] = [
	{
		when: 'ThrowValue',
		procedure: 'ReasonOf',
		uses: ['TakeThrown'],
		lines: [
			'\tIf TakeThrown(given, number, source, description) Then',
			'\t\tIf IsObject(given) Then Set ReasonOf = given Else ReasonOf = given',
			'\t\tExit Function',
			'\tEnd If',
		],
	},
	{
		when: 'TakeThrown',
		procedure: 'RaiseReason',
		uses: ['ThrowValue'],
		lines: ['\tThrowValue reason'],
	},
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
		when: 'MethodOf',
		procedure: 'ShowValue',
		uses: [],
		lines: [
			'\tIf TypeName(value) Like "TsMethod*" Then',
			'\t\tShowValue = "[Function: " & value.key & "]"',
			'\t\tExit Function',
			'\tEnd If',
		],
	},
	...['MakeFunction', 'MethodOf', 'SymbolNew', 'SymbolFor'].map((when) => {
		const [is, kind] = when.startsWith('M') ? ['IsFunction', 'function'] : ['IsSymbol', 'symbol'];
		return {
			when,
			asked: true,
			procedure: 'TypeOfValue',
			uses: [is],
			lines: [
				`\tIf ${is}(value) Then`,
				`\t\tTypeOfValue = "${kind}"`,
				'\t\tExit Function',
				'\tEnd If',
			],
		};
	}),
	...['SymbolNew', 'SymbolFor'].map((when) => ({
		when,
		procedure: 'ShowQuoted',
		uses: ['IsSymbol', 'SymbolText'],
		lines: [
			'\tIf IsSymbol(value) Then',
			'\t\tShowQuoted = SymbolText(value)',
			'\t\tExit Function',
			'\tEnd If',
		],
	})),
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
	// (Node prints what a proxy stands for, and a part of one is read through its traps.)
	{
		when: 'ProxyNew',
		procedure: 'ShowValue',
		uses: [],
		lines: ['\tIf TypeName(value) Like "TsProxy*" Then Set value = value.Target'],
	},
	{
		when: 'ProxyNew',
		procedure: 'Prop',
		uses: ['LetAny'],
		lines: [
			'\tIf TypeName(o) Like "TsProxy*" Then',
			'\t\tLetAny Prop, o.Item(name)',
			'\t\tExit Function',
			'\tEnd If',
		],
	},
	// (The fields that a class does not have: desugar/open-classes.ts.)
	{
		when: 'OthersOf',
		procedure: 'SetMember',
		uses: ['StoredOther'],
		lines: [
			'\tIf IsObject(value) Then',
			'\t\tIf StoredOther(value, name, item) Then Exit Sub',
			'\tEnd If',
		],
	},
	{
		when: 'OthersOf',
		procedure: 'GetMember',
		uses: ['OthersOf'],
		lines: [
			'\tDim others As Object',
			'\tSet others = OthersOf(value)',
			'\tIf Not others Is Nothing Then',
			'\t\tIf others.Exists(name) Then LetAny out, others(name)',
			'\t\tIf Not IsEmpty(out) Then',
			'\t\t\tIf IsObject(out) Then Set GetMember = out Else GetMember = out',
			'\t\t\tExit Function',
			'\t\tEnd If',
			'\tEnd If',
		],
	},
	{
		when: 'OthersOf',
		procedure: 'CallMember',
		uses: ['GetMember', 'IsFunction', 'LetAny', 'NewObject', 'OthersOf'],
		lines: [
			'\tDim held As Variant',
			'\tIf Not OthersOf(value) Is Nothing Then',
			'\t\tIf OthersOf(value).Exists(name) Then LetAny held, GetMember(value, name)',
			'\t\tIf IsFunction(held) Then Set value = NewObject(name, held)',
			'\tEnd If',
		],
	},
	// (The properties of a function are in a Dictionary of its own.)
	...['GetMember', 'SetMember', 'CallMember'].map((procedure) => ({
		when: 'FunctionFields',
		procedure,
		uses: ['IsFunction'],
		lines: [
			// (What SetMember changes is the caller's.)
			procedure === 'SetMember'
				? '\tIf IsFunction(value) Then SetMember FunctionFields(value), name, item: Exit Sub'
				: '\tIf IsFunction(value) Then Set value = FunctionFields(value)',
		],
	})),
	{
		when: 'FunctionFields',
		procedure: 'Prop',
		uses: ['IsFunction'],
		lines: ['\tIf IsFunction(o) Then Set o = FunctionFields(o)'],
	},
	// (A function has no JSON.)
	...['JsonText', 'JsonReplaced'].map((procedure) => ({
		when: 'MakeFunction',
		procedure,
		uses: ['IsFunction'],
		lines: ['\tIf IsFunction(value) Then Exit Function'],
	})),
	...['ToText', 'JsonText'].map((procedure) => ({
		when: 'NewMatch',
		procedure,
		uses: ['IsMatch', 'MatchItems'],
		lines: ['\tIf IsMatch(value) Then value = MatchItems(value)'],
	})),
	{
		// (A group by its number, where the match is not known to be one.)
		when: 'NewMatch',
		procedure: 'ArrayItem',
		uses: ['IsMatch'],
		lines: [
			'\tIf IsMatch(arr) Then',
			'\t\tIf arr.Exists(index) Then ArrayItem = arr(index)',
			'\t\tExit Function',
			'\tEnd If',
		],
	},
	{
		when: 'NewMatch',
		procedure: 'ShowValue',
		uses: ['IsMatch', 'ShowMatch'],
		lines: [
			'\tIf IsMatch(value) Then',
			'\t\tShowValue = ShowMatch(value, depth, indent)',
			'\t\tExit Function',
			'\tEnd If',
		],
	},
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

/** What a program with a `typeof` of its own has among its procedures. */
export const ASKED = 'typeof';

const uses = (r: Refinement, used: ReadonlySet<string>): boolean =>
	used.has(r.when) && used.has(r.procedure) && (!r.asked || used.has(ASKED));

/** What the refinements of the procedures used so far call besides. */
export const refinementUses = (used: ReadonlySet<string>): string[] =>
	REFINEMENTS.filter((r) => uses(r, used)).flatMap((r) => r.uses);

/** A procedure with the lines the program needs in it. */
export function refined(
	name: string,
	procedure: SupportProcedure,
	used: ReadonlySet<string>,
): SupportProcedure {
	const added = new Set(
		REFINEMENTS.filter((r) => r.procedure === name && uses(r, used)).map((r) => r.lines.join('\n')),
	);
	if (!added.size) return procedure;
	const { lines } = procedure;
	const start = lines.findIndex((l) => /^(?:Public|Private) /.test(l));
	let at = start + 1;
	while (lines[at]?.startsWith('\tDim ')) at++;
	return {
		...procedure,
		lines: [
			...lines.slice(0, at),
			...[...added].flatMap((text) => text.split('\n')),
			...lines.slice(at),
		],
	};
}
