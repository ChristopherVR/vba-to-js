// Names of the program that VBA's library has too: `left`, `join`, `err`, an enum with `Right`. VBA
// looks for a name in the procedure, the module and the project before the library, so the
// `Join(xs, ",")` a substitute writes would call the program's `join`. Where a name of the program
// hides the library's, the library is named: `VBA.Join(xs, ",")`.
//
// The text alone does not tell the two apart, so `vbaIdentifier` marks the names of the program that
// need the question asked; `qualifyLibrary` answers it for the finished modules and drops the marks.
import type * as B from '@babel/types';
import { vbaIdentifier as plainIdentifier } from '../bridge/names';
import { isLibraryProcedure } from '../front/library';
import { isVbaKeyword } from '../bridge/vba-names';
import { visitAll } from './function-shape';
import { namesIn } from './order/functions';

/** Ends a name of the program. (No name can be mistaken for one that ends with it.) */
const MARK = 'zQ7ownX4';
const MARKS = new RegExp(MARK, 'gi');

/** Whether the library has a procedure, a constant or an object of a name. */
const isLibraryName = (name: string): boolean =>
	(isLibraryProcedure(name) || /^(?:err|vb[a-z]+)$/i.test(name)) && !isVbaKeyword(name);

/** The VBA name of something the program declares. */
export function vbaIdentifier(name: string): string {
	const text = plainIdentifier(name);
	return isLibraryName(text) ? `${text}${MARK}` : text;
}

/** Text without the marks: a message, a name. */
export const withoutMarks = (text: string): string => text.replace(MARKS, '');

const declared = new WeakMap<B.Node, ReadonlySet<string>>();

/** What the functions of a file declare, in lower case: names that hide those of the project. */
export function declaredNames(file: B.Node): ReadonlySet<string> {
	const known = declared.get(file);
	if (known) return known;
	const out = new Set<string>();
	const add = (p: B.Node | null | undefined): void => {
		for (const name of namesIn(p)) out.add(name.toLowerCase());
	};
	visitAll(file, (n) => {
		if (n.type === 'VariableDeclarator') add(n.id);
		if ('params' in n && Array.isArray(n.params)) for (const p of n.params as B.Node[]) add(p);
	});
	declared.set(file, out);
	return out;
}

export interface NamedModule {
	readonly name: string;
	readonly kind: string;
	readonly code: string;
}

/** Text, a comment, a bracketed name, or a word with the dot before it. */
const TOKEN = /"(?:[^"]|"")*"|'.*$|\[[^\]\r\n]*\]|(\.?)\b([A-Za-z]\w*)/gm;
const PROCEDURE =
	/^\s*(?:(Public|Private|Friend)\s+)?(?:Static\s+)?(?:Sub|Function|Property\s+(?:Get|Let|Set))\s+(\w+)/i;
const PRIVATE = /^\s*(?:Private|Dim)\s/i;
const END = /^\s*End\s+(?:Sub|Function|Property)\b/i;

/** The marked names in a piece of text, without their marks. */
function ownNames(text: string): string[] {
	const out: string[] = [];
	for (const [, dot, word] of text.matchAll(TOKEN))
		if (word && !dot && word.endsWith(MARK)) out.push(word.slice(0, -MARK.length).toLowerCase());
	return out;
}

/** What a procedure of the support module declares: a local `str` is not the library's. */
function locals(text: string): ReadonlySet<string> {
	const given = [...text.matchAll(/\b(?:ByVal|ByRef|ParamArray)\s+(\w+)/g)].map((m) => m[1]);
	const held = [...text.matchAll(/^\s*(?:Dim|Static)\s+(.+)$/gm)].flatMap((m) =>
		(m[1] as string).split(',').map((d) => /^\s*(\w+)/.exec(d)?.[1]),
	);
	return new Set([...given, ...held].map((n) => (n ?? '').toLowerCase()));
}

/** A piece of a module: a procedure, or a line between procedures. */
interface Piece {
	readonly text: string;
	/** What the names in it are to the rest of the module. */
	readonly shares: readonly string[];
	readonly isPrivate: boolean;
	readonly own: ReadonlySet<string>;
}

function pieces(code: string): Piece[] {
	const out: Piece[] = [];
	let open: string[] | null = null;
	let isEnum = '';
	for (const line of code.split('\n')) {
		const start = PROCEDURE.exec(line);
		if (start && !open) open = [];
		if (open) {
			open.push(line);
			if (!END.test(line)) continue;
			const head = PROCEDURE.exec(open[0] as string) as RegExpExecArray;
			const text = open.join('\n');
			const isPrivate = /^private$/i.test(head[1] ?? '');
			out.push({
				text,
				shares: ownNames(head[2] as string),
				isPrivate,
				own: new Set(ownNames(text)),
			});
			open = null;
			continue;
		}
		// The members of an enumeration are seen where it is.
		const enumeration = /^\s*(?:(Private)\s+)?(?:Public\s+)?Enum\b/i.exec(line);
		if (enumeration) isEnum = enumeration[1] ? 'private' : 'public';
		const isPrivate = isEnum ? isEnum === 'private' : PRIVATE.test(line);
		if (/^\s*End\s+Enum\b/i.test(line)) isEnum = '';
		out.push({ text: line, shares: ownNames(line), isPrivate, own: new Set() });
	}
	if (open) out.push({ text: open.join('\n'), shares: [], isPrivate: true, own: new Set() });
	return out;
}

/**
 * The code of the modules with the library named where something else has its name. `support` is the
 * module of the translator's own procedures, `translated` the modules that came from VBA, which name
 * the library themselves.
 */
export function qualifyLibrary(
	modules: readonly NamedModule[],
	support: string,
	translated: ReadonlySet<string>,
): string[] {
	const parsed = modules.map((m) => pieces(m.code));
	// The name of a module or a class hides the library everywhere, and so does what is Public.
	const everywhere = new Set(modules.map((m) => m.name.toLowerCase()));
	const isModule = new Set(everywhere);
	modules.forEach((m, i) => {
		if (m.kind !== 'standard') return;
		for (const p of parsed[i] as Piece[])
			if (!p.isPrivate) for (const name of p.shares) everywhere.add(name);
	});
	return modules.map((m, i) => {
		if (translated.has(m.name)) return withoutMarks(m.code);
		const list = parsed[i] as Piece[];
		const shared = new Set(list.flatMap((p) => p.shares));
		const code = list.map(({ text, own }) => {
			const local = m.name === support ? locals(text) : null;
			return text.replace(
				TOKEN,
				(token, dot: string | undefined, word: string | undefined, at: number) => {
					if (!word || dot || word.endsWith(MARK)) return token;
					const key = word.toLowerCase();
					if (local?.has(key)) return token;
					if (!(own.has(key) || shared.has(key) || everywhere.has(key))) return token;
					if (!isLibraryName(word) && !(key === 'collection' && m.name === support)) return token;
					const next = text.slice(at + word.length, at + word.length + 2);
					// A named argument, `Timer.main` of a module, and `On Error`.
					if (next === ':=' || (next[0] === '.' && isModule.has(key) && key !== 'err'))
						return token;
					// `As Timer` and `New Timer` are the class of the program; only a type is a Collection.
					const before = text.slice(0, at);
					if (key !== 'collection' && /\b(?:As|New|Is|Implements)\s+$/i.test(before)) return token;
					if (key === 'error' && /\bOn\s+$/i.test(before)) return token;
					return `VBA.${word}`;
				},
			);
		});
		return withoutMarks(code.join('\n'));
	});
}
