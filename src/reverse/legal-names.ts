// Names Office refuses. A TypeScript name can be a VBA keyword (`get`, `to`, `date`) or hold what no
// VBA name does (`_x`): the writers put it in brackets, which vba-interpreter reads and the Visual
// Basic editor does not where a name is declared. A class cannot have a public or private member
// named like one of COM's own either (`Release`, `Invoke`). In the text of hand-written files each of
// these gets another name, the same one in every module.
import { DiagnosticBag, START, type Diagnostic } from '../front/diagnostics';
import { NameAllocator } from './names-alloc';
import type { ReversedModule } from './options';
import { verifyVbaOutput, type PlannedProcedure } from './output';
import type { ProgramInfo } from './program-info';
import { isVbaKeyword, vbaName } from '../bridge/vba-names';

/** Members every object of COM has, which a class module cannot declare. */
export const COM_MEMBERS: ReadonlySet<string> = new Set([
	...['queryinterface', 'addref', 'release', 'invoke'],
	...['gettypeinfo', 'gettypeinfocount', 'getidsofnames'],
]);

/** Text, a comment, a bracketed name, or a word with the dot before it. */
const TOKEN = /"(?:[^"]|"")*"|'.*$|\[([^\]\r\n]+)\]|(\.?)\b([A-Za-z]\w*)/gm;

/** Whether a name is written in brackets where it is declared (`step` is not). */
const isRefused = (name: string): boolean => vbaName(name) !== name;

class LegalNames {
	/** Lower-case name to the one that takes its place. */
	private readonly given = new Map<string, string>();
	/** Names a dot can stand before: members, and what a module shares. */
	private readonly members = new Set<string>();
	private readonly interfaces = new Set<string>();

	constructor(
		program: ProgramInfo,
		private readonly names: NameAllocator,
	) {
		for (const { handwritten, cls, functions, variables } of program.files) {
			if (!handwritten) continue;
			for (const key of [...functions.keys(), ...variables.keys()]) this.members.add(key);
			for (const key of cls?.members.keys() ?? []) {
				this.members.add(key);
				if (COM_MEMBERS.has(key)) this.rename(key);
			}
			for (const i of cls?.implements ?? []) this.interfaces.add(i.toLowerCase());
		}
	}

	/** The names given so far, as the TypeScript and the VBA have them. */
	get renamed(): ReadonlyMap<string, string> {
		return this.given;
	}

	text(code: string): string {
		return code.replace(TOKEN, (token, bracketed?: string, dot?: string, word?: string, at = 0) => {
			if (bracketed !== undefined) return this.bracketed(bracketed) ?? token;
			if (word === undefined) return token;
			const key = word.toLowerCase();
			if (COM_MEMBERS.has(key)) return this.given.has(key) ? `${dot}${this.given.get(key)}` : token;
			// (`Debug.Print` stays beside a method called `print`.)
			const isDebug = key === 'print' && /\bDebug$/i.test(code.slice(Math.max(0, at - 6), at));
			if (dot && this.members.has(key) && isRefused(key) && !isDebug)
				return `.${this.rename(word)}`;
			const [, owner, member] = /^(\w+?)_(\w+)$/.exec(word) ?? [];
			if (!owner || !member || !this.interfaces.has(owner.toLowerCase())) return token;
			const lower = member.toLowerCase();
			const refused = this.given.has(lower) || (this.members.has(lower) && isRefused(lower));
			return refused ? `${dot}${owner}_${this.rename(member)}` : token;
		});
	}

	procedures(planned: readonly PlannedProcedure[]): PlannedProcedure[] {
		return planned.map((p) => ({ ...p, name: this.text(p.name) }));
	}

	/** The name for `[name]`, or null for brackets that are a placeholder. */
	private bracketed(name: string): string | null {
		const plain = /^[A-Za-z]\w*$/.test(name);
		return plain && !isVbaKeyword(name) ? null : this.rename(name);
	}

	private rename(name: string): string {
		const key = name.toLowerCase();
		const known = this.given.get(key);
		if (known) return known;
		const letters = name
			.normalize('NFD')
			.replace(/[^A-Za-z0-9_]/g, '')
			.replace(/^[\d_]+/, '');
		const usable =
			letters !== '' && !isVbaKeyword(letters) && !COM_MEMBERS.has(letters.toLowerCase());
		const made = this.names.fresh(usable ? letters : `${letters || 'unused'}Value`);
		this.given.set(key, made);
		return made;
	}
}

/** What each module of a file declares, by the module's name. */
export type Planned = Map<string, readonly PlannedProcedure[]>;

/** Tells the support module the names that members looked up by name have now. */
function withOwnNames(code: string, renamed: readonly (readonly [string, string])[]): string {
	if (!renamed.length) return code;
	return code.replace(/^([ \t]*)OwnName = name$/m, (_, indent: string) =>
		[
			'Select Case name',
			...renamed.map(([from, to]) => `${indent}Case "${from}": OwnName = "${to}"`),
			`${indent}Case Else: OwnName = name`,
			'End Select',
		]
			.map((line) => indent + line)
			.join('\r\n'),
	);
}

/**
 * Gives the names Office refuses another one, in every module that is not the translator's (its own
 * come from VBA), and says which.
 */
export function legalNames(
	modules: ReversedModule[],
	program: ProgramInfo,
	names: NameAllocator,
	planned: Planned,
): Diagnostic[] {
	const translated = new Set(program.files.filter((m) => !m.handwritten).map((m) => m.name));
	const first = program.files.find((m) => m.handwritten);
	if (!first) return [];
	// The names each procedure made up are known only from the text.
	const words = modules.flatMap((m) => m.code.match(/[A-Za-z]\w*/g) ?? []);
	const legal = new LegalNames(program, new NameAllocator(words, names));
	// Twice, as a member can be used in a module before the one that declares it.
	for (const m of modules) if (!translated.has(m.name)) legal.text(m.code);
	modules.forEach((m, i) => {
		const code = translated.has(m.name) ? m.code : legal.text(m.code);
		if (code === m.code) return;
		const plan = planned.get(m.name);
		if (plan) verifyVbaOutput(code, m.kind, legal.procedures(plan), m.basic);
		modules[i] = { ...m, code };
	});
	modules.forEach((m, i) => {
		modules[i] = { ...m, code: withOwnNames(m.code, [...legal.renamed]) };
	});
	const bag = new DiagnosticBag(first.name);
	for (const [from, to] of legal.renamed)
		bag.warning(
			'substitute',
			`Visual Basic refuses ${from} as the name of something a project declares: it is ${to}`,
			START,
		);
	return bag.items;
}
