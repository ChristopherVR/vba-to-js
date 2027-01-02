// The support procedures of a program that has arrays in objects: its shared arrays
// (desugar/shared-lists), and those of its classes that extend Array (desugar/collections.ts). What
// takes a value of any kind takes the array for such an object.
import type { SupportProcedure } from './support-procedure';

/** A class whose objects hold an array in a field. */
export interface ListClass {
	readonly cls: string;
	readonly field: string;
	/** What console.log says before the items: `List(2) [ 1, 2 ]`. */
	readonly shown: string | null;
}

/** The parameter that may be such an object. */
const TAKES: Readonly<Record<string, string>> = {
	...{ ShowValue: 'value', ToText: 'value', JsonText: 'value', TextOfNumber: 'value' },
	...{ ItemsOfAny: 'value', EntriesOfAny: 'value', FieldsOfAny: 'value' },
	...{ ValuesOf: 'value', Walked: 'value', PlacesOf: 'value', KeysOf: 'value', ItemsOf: 'value' },
	...{
		GetMember: 'value',
		CallMember: 'value',
		ItemAt: 'value',
		ItemOf: 'value',
		Prop: 'o',
		HasKey: 'value',
		HasMember: 'value',
		Entries: 'd',
	},
	...{ PlainKeys: 'value', PlainValues: 'o', PlainEntries: 'o', PlainObject: 'value' },
	...{ JoinText: 'items', PromiseJoin: 'items', GroupBy: 'items', NewSet: 'items' },
	...{ ListPart: 'value', FromEntries: 'pairs', MapFromEntries: 'entries', Concat: 'x' },
};

/** Procedures that take an array ByRef, to save the copy: they call themselves with that of a list. */
const AGAIN: Readonly<Record<string, string>> = {
	...{ ArrayLength: 'arr', Length: 'value', ArrayAt: 'arr', ArrayItem: 'arr' },
	...{ ArraySlice: 'arr', ArrayIndexOf: 'arr', ArrayLastIndexOf: 'arr', Slice: 'x' },
	...{ Includes: 'x', IndexOf: 'x', LastIndexOf: 'x' },
};

/** What a class of the program that extends Array needs: how its objects are written as text. */
const WRITTEN = /^(?:ShowValue|ToText|JsonText)$/;

/** A copy of such an object is one too. */
const copying =
	(name: string) =>
	({ cls, field }: ListClass): string =>
		`	If TypeName(value) = "${cls}" Then
		Dim made As ${cls}
		Set made = New ${cls}
		made.${field} = ${name}(value.${field})
		Set ${name} = made
		Exit Function
	End If`;

/** What else such an object needs, before the first statement of a procedure. */
const OWN: Readonly<Record<string, (list: ListClass) => string>> = {
	Clone: copying('Clone'),
	JsonCopy: copying('JsonCopy'),
	ArrayFlat: (list) => unwrapped('items', list),
	SetMember: ({ cls, field }) => `	If TypeName(value) = "${cls}" And name <> "${field}" Then
		Dim kept As Variant
		kept = value.${field}
		SetMember kept, name, item
		value.${field} = kept
		Exit Sub
	End If`,
};

/** Takes the arrays of the objects that an array holds. */
const unwrapped = (array: string, { cls, field }: ListClass): string => `	Dim at As Long
	For at = LBound(${array}) To UBound(${array})
		If TypeName(${array}(at)) = "${cls}" Then ${array}(at) = ${array}(at).${field}
	Next`;

/** `ArrayConcat` takes its arguments as they are in the caller, so it only reads them. */
const joining = (p: SupportProcedure, { cls, field }: ListClass): SupportProcedure => ({
	...p,
	lines: p.lines.flatMap((l) =>
		/^\t\tIf IsArray\(parts\(i\)\)/.test(l)
			? [
					`\t\tIf TypeName(parts(i)) = "${cls}" Then`,
					`\t\t\tFor Each item In parts(i).${field}`,
					'\t\t\t\tArrayPush out, item',
					'\t\t\tNext',
					l.replace('If', 'ElseIf'),
				]
			: [l],
	),
});

/** `If TypeName(arr) = "SharedList" Then` the same procedure for the array. */
function again(name: string, p: SupportProcedure, { cls, field }: ListClass): string {
	const head = p.lines.find((l) => l.startsWith('Public Function ')) ?? '';
	const names = [...head.matchAll(/(?:ByRef|ByVal) (\w+)/g)].map(([, n]) => n);
	const takes = AGAIN[name];
	const call = `${name}(${names.map((n) => (n === takes ? `${n}.${field}` : n)).join(', ')})`;
	const store = /^Array(?:At|Item)$/.test(name)
		? `If IsObject(${call}) Then Set ${name} = ${call} Else ${name} = ${call}`
		: `${name} = ${call}`;
	return `\tIf TypeName(${takes}) = "${cls}" Then
		${store}
		Exit Function
	End If`;
}

/** The first line that is not part of the head of a procedure or a declaration. */
function start(lines: readonly string[]): number {
	const head = lines.findIndex((l) => /^(?:Public|Private) (?:Function|Sub) /.test(l));
	const at = lines.findIndex((l, i) => i > head && !/^\t(?:Dim|Const|Static) /.test(l));
	return at < 0 ? lines.length : at;
}

/** A support procedure that knows a class of lists. */
export function withLists(name: string, p: SupportProcedure, list: ListClass): SupportProcedure {
	const takes = Object.hasOwn(TAKES, name) ? (TAKES[name] as string) : null;
	const own = Object.hasOwn(OWN, name) ? OWN[name] : null;
	if (list.shown !== null && !WRITTEN.test(name)) return p;
	if (name === 'ArrayConcat') return joining(p, list);
	const repeats = Object.hasOwn(AGAIN, name);
	if (!takes && !own && !repeats) return p;
	// (An array that the caller has stays what it is.)
	const lines = p.lines.map((l) =>
		takes && /^(?:Public|Private) Function /.test(l)
			? l.replace(`ByRef ${takes} `, `ByVal ${takes} `)
			: name === 'Concat'
				? l.replace('If IsArray(parts(i)) Or', `$& TypeName(parts(i)) = "${list.cls}" Or`)
				: l,
	);
	const { cls, field, shown } = list;
	const said = name === 'ShowValue' && shown !== null;
	// (The field itself is asked for where the kind of the list is known.)
	const other = name === 'GetMember' ? ` And name <> "${field}"` : '';
	const added = said
		? `\tIf TypeName(value) = "${cls}" Then
		ShowValue = "${shown}(" & ArrayLength(value.${field}) & ") " & ShowValue(value.${field}, depth, indent)
		Exit Function
	End If`
		: takes
			? `\tIf TypeName(${takes}) = "${cls}"${other} Then ${takes} = ${takes}.${field}`
			: repeats
				? again(name, p, list)
				: (own?.(list) ?? '');
	const at = start(lines);
	return { ...p, lines: [...lines.slice(0, at), ...added.split('\n'), ...lines.slice(at)] };
}
