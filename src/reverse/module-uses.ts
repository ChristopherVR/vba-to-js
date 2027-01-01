// Which variables of a hand-written file its other modules use: a class of the file (a module of its
// own in VBA) or a file that imports them. Such a variable is Public, and whoever uses one whose
// value the module's initialiser sets calls the initialiser first.
import type * as B from '@babel/types';
import { declarationOf } from './file-header';
import type { ModuleInfo } from './program-info';
import { isConstantText } from './syntax';
import { mentions } from './walk';

const lower = (s: string): string => s.toLowerCase();

/** The module a relative import names (`./ModB` is `modb`). */
const moduleOf = (source: string): string =>
	lower(source.replace(/^.*\//, '').replace(/\.[jt]s$/, ''));

export class ModuleUses {
	/** The variables of a module that other modules use, by their TypeScript names. */
	private readonly outside = new Map<ModuleInfo, Set<string>>();
	/** The modules whose initialiser a module calls. */
	private readonly calls = new Map<ModuleInfo, ModuleInfo[]>();
	/** The modules whose initialiser others call. */
	private readonly called = new Set<ModuleInfo>();

	constructor(private readonly files: readonly ModuleInfo[]) {
		for (const home of files) {
			if (!home.handwritten || home.kind !== 'standard' || home.only) continue;
			const variables = topLevel(home);
			for (const user of files) if (user !== home) this.use(home, variables, user);
		}
	}

	/** Whether another module uses the variable `name` of `home`. */
	isUsed(home: ModuleInfo, name: string): boolean {
		return this.outside.get(home)?.has(name) === true;
	}

	initialisersFor(user: ModuleInfo): readonly ModuleInfo[] {
		return this.calls.get(user) ?? [];
	}

	isCalled(home: ModuleInfo): boolean {
		return this.called.has(home);
	}

	/** The file's own module, whose names a class split out of the file reads as they stand. */
	homeOf(user: ModuleInfo): ModuleInfo | undefined {
		if (!user.only || !user.handwritten) return undefined;
		return this.files.find((m) => m.file === user.file && !m.only && m.kind === 'standard');
	}

	private use(
		home: ModuleInfo,
		variables: ReadonlyMap<string, B.VariableDeclarator & { constant?: boolean }>,
		user: ModuleInfo,
	): void {
		const names =
			user.file === home.file
				? [...variables.keys()].filter((name) => mentions(user.only, new Set([name])))
				: importsFrom(user, home).filter((name) => variables.has(name));
		if (!names.length) return;
		const used = this.outside.get(home) ?? new Set();
		this.outside.set(home, used);
		for (const name of names) used.add(name);
		if (!names.some((name) => needsValue(variables.get(name)))) return;
		this.called.add(home);
		this.calls.set(user, [...(this.calls.get(user) ?? []), home]);
	}
}

type Variable = B.VariableDeclarator & { constant?: boolean };

function topLevel(home: ModuleInfo): Map<string, Variable> {
	const out = new Map<string, Variable>();
	for (const s of home.source.program?.body ?? []) {
		const d = declarationOf(s);
		if (d.type !== 'VariableDeclaration') continue;
		for (const v of d.declarations)
			if (v.id.type === 'Identifier') out.set(v.id.name, { ...v, constant: d.kind === 'const' });
	}
	return out;
}

/** The names a file (or a class of it that mentions them) imports from `home`. */
function importsFrom(user: ModuleInfo, home: ModuleInfo): string[] {
	const out: string[] = [];
	for (const s of user.source.program?.body ?? []) {
		if (s.type !== 'ImportDeclaration' || moduleOf(s.source.value) !== lower(home.name)) continue;
		for (const sp of s.specifiers) {
			if (sp.type !== 'ImportSpecifier' || sp.imported.type !== 'Identifier') continue;
			const scope = user.only ?? user.source.program;
			if (mentions(scope, new Set([sp.local.name]))) out.push(sp.imported.name);
		}
	}
	return out;
}

/** Whether a variable starts with a value that only the initialiser can give it. */
function needsValue(v: Variable | undefined): boolean {
	const init = v?.init;
	if (!init || init.type === 'NullLiteral') return false;
	if (init.type === 'Identifier') return init.name !== 'undefined';
	if (init.type === 'StringLiteral' && !isConstantText(init.value, false)) return true;
	const literal = /^(?:Numeric|String|Boolean)Literal$/.test(init.type);
	return !literal || !v.constant;
}
