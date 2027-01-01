// A module of Node that is functions: a file of the program with those that it uses.
import type * as B from '@babel/types';
import { find, id, keyName, member, rewrite } from '../desugar/rewrite';
import type { TsModuleInput } from '../options';
import { asked, asText, namesNode } from './asking';

/** What a declaration uses of its module, and its text. */
export type Part = readonly [uses: readonly string[], text: string];

export interface FunctionModule {
	/** The name Node has for it, and another one. */
	readonly node: string;
	readonly also?: string;
	readonly file: string;
	readonly parts: Readonly<Record<string, Part>>;
	/** The function that the module itself is: `assert(x)`. */
	readonly called?: string;
	/** Other names of functions; '' for the module itself. */
	readonly same?: Readonly<Record<string, string>>;
	/** More such names where the program asks for the module as `also`, or as one of its names ''. */
	readonly strict?: Readonly<Record<string, string>>;
	/** Names that another pass reads. */
	readonly read?: readonly string[];
}

/** Writes what the programs take of a module as that of its file; null when none asks for it. */
export function functionModule(
	programs: readonly B.Program[],
	module: FunctionModule,
): TsModuleInput | null {
	const used = new Set<string>();
	let isAsked = false;
	for (const p of programs) if (new Asking(p, module, used).run()) isAsked = true;
	if (!isAsked) return null;
	if (!used.size) {
		for (const p of programs) p.body = p.body.filter((s) => !isUnused(s, `./${module.file}`));
		return null;
	}
	for (const name of used) for (const more of module.parts[name]?.[0] ?? []) used.add(more);
	const texts = Object.entries(module.parts).flatMap(([name, [, text]]) =>
		used.has(name) ? [text] : [],
	);
	return { fileName: `${module.file}.ts`, source: `${texts.join('\n')}\n` };
}

/** `const os = require('os');` of a file that uses nothing of it. */
function isUnused(s: B.Statement, path: string): boolean {
	if (s.type === 'ImportDeclaration') return s.source.value === path;
	if (s.type === 'ExpressionStatement') return asked(s.expression, (p) => p === path);
	if (s.type !== 'VariableDeclaration') return false;
	s.declarations = s.declarations.filter((d) => !asked(d.init, (p) => p === path));
	return !s.declarations.length;
}

class Asking {
	/** The names that the program gives the module as a whole. */
	private readonly whole = new Set<string>();
	private readonly isNode: (source: string) => boolean;
	/** The names that stand for another one in this program. */
	private readonly same: Record<string, string>;

	constructor(
		private readonly program: B.Program,
		private readonly module: FunctionModule,
		private readonly used: Set<string>,
	) {
		const { node, also } = module;
		this.same = { ...module.same };
		this.isNode = (s) => {
			const isOther = !!also && namesNode(also)(s);
			if (isOther) this.strict();
			return isOther || namesNode(node)(s);
		};
	}

	run(): boolean {
		const { program } = this;
		const asks = find(
			program,
			(n): n is B.Node =>
				asked(n, this.isNode) || (n.type === 'ImportDeclaration' && this.isNode(n.source.value)),
		);
		if (!asks.length || !this.isKnown()) return false;
		rewrite(program, (n) => {
			if (n.type === 'ImportDeclaration' && this.isNode(n.source.value)) this.imported(n);
			if (n.type === 'ObjectPattern') this.pattern(n);
			if (asked(n, this.isNode)) n.arguments = [asText(`./${this.module.file}`)];
			return undefined;
		});
		const { called } = this.module;
		rewrite(program, (n, _, key) => {
			if (n.type === 'MemberExpression' && this.isWhole(n.object)) this.named(n);
			if (n.type !== 'Identifier' || !this.whole.has(n.name) || key !== 'callee' || !called)
				return undefined;
			this.used.add(called);
			return member(id(n.name), called);
		});
		return true;
	}

	private strict(): void {
		Object.assign(this.same, this.module.strict);
	}

	/** Collects the names of the module; false where the program uses what is not written here. */
	private isKnown(): boolean {
		const { same } = this;
		const { parts } = this.module;
		const patterns: B.ObjectPattern[] = [];
		for (const n of find(this.program, (_): _ is B.Node => true)) {
			if (n.type === 'ImportDeclaration' && this.isNode(n.source.value))
				for (const x of n.specifiers) {
					const name = x.type === 'ImportSpecifier' ? (x.imported as B.Identifier).name : '';
					if (same[name] === '') this.strict();
					if (!name || same[name] === '') this.whole.add(x.local.name);
					else if (!(name in parts) && !(name in same)) return false;
				}
			if (n.type !== 'VariableDeclarator') continue;
			const e = n.init;
			const isStrict =
				e?.type === 'MemberExpression' &&
				asked(e.object, this.isNode) &&
				same[keyName({ key: e.property } as B.Node) ?? ''] === '';
			if (isStrict) {
				n.init = (e as B.MemberExpression).object as B.Expression;
				this.strict();
			}
			if (!asked(n.init, this.isNode)) continue;
			if (n.id.type === 'Identifier') this.whole.add(n.id.name);
			if (n.id.type !== 'ObjectPattern') continue;
			// (A name that nothing uses need not be known.)
			n.id.properties = n.id.properties.filter((p) => this.isUsed(p));
			// `const { strict: assert } = require('assert')`
			const [only, more] = n.id.properties;
			const isWhole = only?.type === 'ObjectProperty' && same[keyName(only) ?? ''] === '';
			if (isWhole && !more && only.value.type === 'Identifier') {
				this.strict();
				this.whole.add(only.value.name);
				n.id = only.value;
			} else if (n.id.properties.some((p) => same[keyName(p) ?? ''] === '')) return false;
			else patterns.push(n.id);
		}
		// `assert.strict.equal(a, b)`
		rewrite(this.program, (n) => {
			if (n.type !== 'MemberExpression' || n.object.type !== 'MemberExpression') return undefined;
			const { object, property } = n.object;
			if (object.type !== 'Identifier' || !this.whole.has(object.name)) return undefined;
			if (same[keyName({ key: property } as B.Node) ?? ''] !== '') return undefined;
			const name = keyName({ key: n.property } as B.Node) ?? '';
			return member(object, this.module.strict?.[name] ?? name);
		});
		const names = [
			...patterns.flatMap((p) => p.properties.map((x) => keyName(x) ?? '')),
			...find(
				this.program,
				(n): n is B.MemberExpression =>
					n.type === 'MemberExpression' &&
					(asked(n.object, this.isNode) ||
						(n.object.type === 'Identifier' && this.whole.has(n.object.name))),
			).map((n) => keyName({ key: n.property, computed: n.computed } as unknown as B.Node) ?? ''),
		];
		for (const p of patterns) this.patterns.add(p);
		const read = this.module.read ?? [];
		const own = names.filter((n) => !read.includes(n));
		return own.every((n) => n in parts || n in same) && own.length + Number(!read.length) > 0;
	}

	private readonly patterns = new Set<B.Node>();

	private isUsed(p: B.ObjectProperty | B.RestElement): boolean {
		if (p.type !== 'ObjectProperty' || p.value.type !== 'Identifier') return true;
		const { name } = p.value;
		// (Once more as the key, in `{ readFileSync }`.)
		const own = find(p, (n): n is B.Identifier => n.type === 'Identifier' && n.name === name);
		const all = find(
			this.program,
			(n): n is B.Identifier => n.type === 'Identifier' && n.name === name,
		);
		return all.length > own.length;
	}

	private isWhole(n: B.Node): boolean {
		return (
			(n.type === 'Identifier' && this.whole.has(n.name)) ||
			asked(n, (s) => s === `./${this.module.file}`)
		);
	}

	/** The name that the file has for one of the module. */
	private own(name: string): string {
		const own = this.same[name] ?? name;
		this.used.add(own);
		return own;
	}

	private named(n: B.MemberExpression): void {
		const name = keyName({ key: n.property } as B.Node) ?? '';
		if (this.module.read?.includes(name)) return;
		if (this.same[name] !== '') n.property = id(this.own(name));
	}

	private imported(n: B.ImportDeclaration): void {
		n.source = asText(`./${this.module.file}`);
		const isOne = (x: B.ImportDeclaration['specifiers'][number]): x is B.ImportSpecifier =>
			x.type === 'ImportSpecifier' && !this.whole.has(x.local.name);
		n.specifiers = n.specifiers.map((x) => {
			if (!isOne(x))
				return { type: 'ImportNamespaceSpecifier', local: x.local } as B.ImportNamespaceSpecifier;
			x.imported = id(this.own((x.imported as B.Identifier).name));
			return x;
		});
	}

	private pattern(n: B.ObjectPattern): void {
		if (!this.patterns.has(n)) return;
		for (const p of n.properties)
			if (p.type === 'ObjectProperty')
				Object.assign(p, { key: id(this.own(keyName(p) ?? '')), shorthand: false });
	}
}
