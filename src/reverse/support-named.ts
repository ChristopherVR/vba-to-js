// The members that the program reaches by a name it writes out, on values of which nothing tells
// what they are. CallByName would find them as well, but an error raised in what it calls comes
// back as error 440 without its text; `target.run(x)` keeps the number, the source and the text.
import type { SupportProcedure } from './support-procedure';
import { vbaIdentifier } from './own-names';

type Text = readonly string[];

const isTaken = (name: string): boolean => /^[A-Za-z]\w*$/.test(name);

export class NamedMembers {
	private readonly calls = new Map<string, Set<number>>();
	private readonly reads = new Set<string>();
	private readonly stores = new Set<string>();
	/** The classes that have a function in a field of that name: `step = (n: number) => n + 1`. */
	functionFields: (name: string) => readonly string[] = () => [];
	/** Those where nothing says what the field holds: what is called there is a function. */
	openFields: (name: string) => readonly string[] = () => [];

	/** `value.name(...)` with so many arguments; what a Dictionary holds is a function value. */
	call(name: string, count: number): void {
		for (const n of [name, 'Apply'])
			if (isTaken(n)) this.calls.set(n, (this.calls.get(n) ?? new Set()).add(count));
	}

	read(name: string): void {
		if (isTaken(name)) this.reads.add(name);
	}

	store(name: string): void {
		if (isTaken(name)) this.stores.add(name);
	}

	/** A procedure of the table with the members of this program before its CallByName. */
	refine(name: string, p: SupportProcedure): SupportProcedure {
		const lines = this.lines(name, p.lines);
		return lines === p.lines ? p : { ...p, lines };
	}

	private lines(name: string, lines: Text): Text {
		if (name === 'CallMember')
			return wrapped(
				lines,
				/^\tSelect Case UBound\(args\)$/,
				'Select Case method & "/" & (UBound(args) + 1)',
				[...this.calls].flatMap(([method, counts]) =>
					[...counts].map((n) => {
						const args = Array.from({ length: n }, (_, i) => `args(${i})`).join(', ');
						const own = `LetAny out, target.${vbaIdentifier(method)}`;
						const held = [...this.functionFields(method), ...this.openFields(method)]
							.map((c) => `TypeName(target) = "${c}"`)
							.join(' Or ');
						const call = held
							? `If ${held} Then ${own}.Apply(${args}) Else ${own}(${args})`
							: `${own}(${args})`;
						return `Case "${method}/${n}": ${call}`;
					}),
				),
			);
		if (name === 'ReadProperty')
			return wrapped(
				lines,
				/^\tLetAny ReadProperty, CallByName/,
				'Select Case name',
				[...this.reads].map((m) => `Case "${m}": LetAny ReadProperty, value.${vbaIdentifier(m)}`),
			);
		if (name === 'SetMember')
			return wrapped(
				lines,
				/^\t\tIf IsObject\(item\) Then CallByName/,
				'Select Case name',
				[...this.stores].map((m) => {
					const at = `value.${vbaIdentifier(m)}`;
					return `Case "${m}": If IsObject(item) Then Set ${at} = item Else ${at} = item`;
				}),
			);
		return lines;
	}
}

/** Puts the statement that starts at a line (up to its End Select) in the Case Else of another. */
function wrapped(lines: Text, from: RegExp, select: string, cases: Text): Text {
	const start = lines.findIndex((l) => from.test(l));
	if (start < 0 || !cases.length) return lines;
	const indent = /^\t*/.exec(lines[start] as string)?.[0] ?? '';
	const end = lines[start]?.trim().startsWith('Select Case')
		? lines.indexOf(`${indent}End Select`, start)
		: start;
	return [
		...lines.slice(0, start),
		`${indent}${select}`,
		...cases.map((c) => `${indent}\t${c}`),
		`${indent}\tCase Else`,
		...lines.slice(start, end + 1).map((l) => `\t\t${l}`),
		`${indent}End Select`,
		...lines.slice(end + 1),
	];
}
