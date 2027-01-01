// The library under other names: `const { max } = Math`, `const log = console.log`, and its methods
// on something else: `Array.prototype.slice.call(xs, 1)`, `Math.max.apply(null, xs)`. Each use says
// the library's own name, `Math.max(...xs)` and `xs.slice(1)`, which the writers know.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { declared, type Project } from './files';
import { isMember, memberName } from './methods';
import { call, find, id, member, rewrite } from './rewrite';
import { Bindings, patternNames } from './steps/bindings';

/** The objects of the library that have only functions and constants. */
const HOLDERS = /^(?:Math|Object|JSON|console|Number|String|Array|Date|Promise|Reflect)$/;

/** The functions of the library that stand alone. */
const ALONE =
	/^(?:parseInt|parseFloat|isNaN|isFinite|String|Number|Boolean|encodeURIComponent|decodeURIComponent)$/;

const PROTOTYPES = /^(?:Array|String|Number|Map|Set|Date|RegExp)$/;

class LibraryAliases {
	private readonly files: readonly Bindings[];

	constructor(private readonly project: Project) {
		this.files = project.files.map((f) => new Bindings(f.program));
	}

	apply(): void {
		for (const { program } of this.project.files) {
			const kept = new Set(
				program.body.flatMap((s) => (s.type === 'ExportNamedDeclaration' ? [declared(s)] : [])),
			);
			rewrite(program, (n) =>
				n.type === 'VariableDeclaration' && this.isFixed(n) && !kept.has(n as B.Statement)
					? this.declaration(n)
					: undefined,
			);
			rewrite(program, (n) => {
				const at = n.type === 'ObjectProperty' && n.shorthand ? this.uses.get(n.value) : null;
				if (at) (n as B.ObjectProperty).shorthand = false;
				return this.uses.get(n)?.();
			});
			rewrite(program, (n) => (n.type === 'CallExpression' ? this.borrowed(n) : undefined));
		}
	}

	/** What stands for each use of another name. */
	private readonly uses = new Map<B.Node, () => B.Expression>();

	private isFree(e: B.Node, names: RegExp): e is B.Identifier {
		return e.type === 'Identifier' && names.test(e.name) && !this.files.some((all) => all.of(e));
	}

	/** Whether nothing gives the names of a declaration another value. */
	private isFixed(n: B.VariableDeclaration): boolean {
		if (n.kind === 'const') return true;
		const names = n.declarations.flatMap((d) => patternNames(d.id));
		const all = names.map((name) => this.files.map((f) => f.of(name)).find((b) => b));
		return all.every((b) => b && !b.uses.some((u) => u.write));
	}

	/** Takes the names a declaration gives to the library out of it. */
	private declaration(n: B.VariableDeclaration): B.Node | undefined {
		const left = n.declarations.filter((d) => {
			const from = d.init && plain(d.init);
			if (!from) return true;
			if (d.id.type === 'Identifier') {
				const isOne = isMember(from) && memberName(from) !== null && this.isLibrary(from);
				if (!isOne && !this.isFree(from, ALONE)) return true;
				this.names(d.id, () => copied(from));
				return false;
			}
			if (d.id.type !== 'ObjectPattern' || !this.isFree(from, HOLDERS)) return true;
			const parts = d.id.properties.map((p) =>
				p.type === 'ObjectProperty' && !p.computed && p.value.type === 'Identifier'
					? { name: (p.key as B.Identifier).name, as: p.value }
					: null,
			);
			if (parts.some((p) => !p?.name)) return true;
			for (const p of parts) if (p) this.names(p.as, () => member(id(from.name), p.name));
			return false;
		});
		if (left.length === n.declarations.length) return undefined;
		if (left.length) return { ...n, declarations: left };
		return { type: 'EmptyStatement', loc: n.loc } as B.EmptyStatement;
	}

	/** `Math.max`, `String.prototype.trim`. */
	private isLibrary(e: B.Node): boolean {
		if (!isMember(e)) return false;
		const on = e.object;
		if (this.isFree(on, HOLDERS)) return /^[a-z]/.test(memberName(e) ?? '');
		// (`Shape.prototype.draw` of a class of the program too, for `draw.call(shape)`.)
		return (
			this.prototype(on) ||
			(isMember(on) && memberName(on) === 'prototype' && on.object.type === 'Identifier')
		);
	}

	private prototype(e: B.Node): boolean {
		return (
			(e.type === 'ArrayExpression' && !e.elements.length) ||
			(isMember(e) &&
				memberName(e) === 'prototype' &&
				(this.isFree(e.object, PROTOTYPES) || this.isFree(e.object, /^Object$/)))
		);
	}

	private names(name: B.Identifier, by: () => B.Expression): void {
		for (const all of this.files) for (const u of all.of(name)?.uses ?? []) this.uses.set(u.id, by);
	}

	/** `Math.max.apply(null, xs)` and `Array.prototype.map.call(xs, f)`. */
	private borrowed(n: B.CallExpression): B.Expression | undefined {
		const c = n.callee;
		const how = isMember(c) ? memberName(c) : null;
		const f = isMember(c) ? plain(c.object) : null;
		if (!isMember(f) || !/^(?:call|apply|bind)$/.test(how ?? '')) return undefined;
		const name = memberName(f);
		const [to, ...rest] = n.arguments as B.Expression[];
		if (name === null) return undefined;
		const list = rest[0];
		const args = (
			how !== 'apply' || !list
				? rest
				: list.type === 'ArrayExpression'
					? list.elements
					: [{ type: 'SpreadElement', argument: list }]
		) as B.Expression[];
		if (this.isFree(f.object, HOLDERS) && name !== 'prototype') {
			if (how === 'bind') return rest.length ? undefined : (f as B.Expression);
			return { ...call(f as B.Expression, args), loc: n.loc } as B.Expression;
		}
		if (!to || how === 'bind' || !this.prototype(f.object)) return undefined;
		const isObject = isMember(f.object) && this.isFree(f.object.object, /^Object$/);
		if (isObject && name !== 'hasOwnProperty') return undefined;
		// A text has no `map` of its own: its characters do.
		const isText = to.type === 'StringLiteral' || to.type === 'TemplateLiteral';
		const isList = isMember(f.object) ? this.isFree(f.object.object, /^Array$/) : true;
		const on = isText && isList ? call(member(id('Array'), 'from'), [to]) : to;
		if (isObject) return call(member(id('Object'), 'hasOwn'), [to, ...args]);
		return { ...call(member(on, name), args), loc: n.loc } as B.Expression;
	}
}

const copied = (e: B.Node): B.Expression =>
	isMember(e)
		? member(copied(e.object), memberName(e) as string)
		: e.type === 'ArrayExpression'
			? ({ type: 'ArrayExpression', elements: [] } as unknown as B.Expression)
			: id((e as B.Identifier).name);

/** Writes the names a program gives to the library as the library's own. */
export function libraryAliases(project: Project): void {
	const isUsed = (n: B.Node): n is B.Identifier =>
		n.type === 'Identifier' &&
		(HOLDERS.test(n.name) || PROTOTYPES.test(n.name) || ALONE.test(n.name));
	if (project.files.some(({ program }) => find(program, isUsed).length))
		new LibraryAliases(project).apply();
}
