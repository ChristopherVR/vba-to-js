// CommonJS: `const { total } = require('./lib')` and `module.exports = { total }` as the imports and
// exports they stand for, in the files that are written so.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { NameAllocator } from '../names-alloc';
import { swapped } from './exported-names';
import { declared, moduleName, type HandFile } from './files';
import { find, id, keyName, member, rewrite, variable } from './rewrite';

/** Whether a module gives one value, or values by name. */
type Kind = 'one' | 'named';

interface Shape {
	readonly kind: Kind;
	/** The names put on the one value, and whether they are the value itself (`exports.default`). */
	readonly also: ReadonlyMap<string, boolean>;
}

const isMember = (n: B.Node | null | undefined): n is B.MemberExpression =>
	n?.type === 'MemberExpression';

const named = (n: B.Node, name: string): boolean => n.type === 'Identifier' && n.name === name;

/** `module.exports`. */
const isWhole = (n: B.Node): boolean =>
	isMember(n) && !n.computed && named(n.object, 'module') && named(n.property, 'exports');

/** The name in `exports.total` and `module.exports.total`. */
const exportedName = (n: B.Node): string | null =>
	isMember(n) && (named(n.object, 'exports') || isWhole(n.object))
		? keyName({ key: n.property, computed: n.computed } as unknown as B.Node)
		: null;

/** The path in `require('./lib')`. */
const required = (n: B.Node | null | undefined): string | null => {
	const e = n && plain(n);
	if (e?.type !== 'CallExpression' || !named(e.callee, 'require')) return null;
	const [path] = e.arguments;
	return path?.type === 'StringLiteral' && path.value.startsWith('.') ? path.value : null;
};

const hasKeys = (e: B.Node): e is B.ObjectExpression =>
	e.type === 'ObjectExpression' &&
	e.properties.every((p) => p.type !== 'SpreadElement' && keyName(p) !== null);

export function commonModules(files: readonly HandFile[], names: NameAllocator): void {
	const shapes = new Map<string, Shape>();
	for (const file of files) {
		const isModule = file.program.body.some((s) => s.type === 'ExportNamedDeclaration');
		const shape =
			new Exports(file, names).run() ??
			(isModule ? ({ kind: 'named', also: new Map() } satisfies Shape) : null);
		if (shape) shapes.set(moduleName(file.fileName).toLowerCase(), shape);
	}
	// (`require('./shapes');` of a file that only registers what it makes, and exports nothing.)
	const all = new Set(files.map((file) => moduleName(file.fileName).toLowerCase()));
	for (const file of files) imports(file, shapes, all, names);
}

class Exports {
	private readonly out: B.Statement[] = [];
	private readonly own: Set<string>;
	private shape: Kind | null = null;
	/** Exported names that something else has in this file, with what was given instead. */
	private readonly moved = new Map<string, string>();
	private readonly also = new Map<string, boolean>();
	/** The name of the one value in this file. */
	private one: string | null = null;

	constructor(
		private readonly file: HandFile,
		private readonly names: NameAllocator,
	) {
		this.own = new Set(
			file.program.body.flatMap((s) => {
				const d = declared(s);
				if (d.type === 'VariableDeclaration')
					return d.declarations.flatMap((v) =>
						find(v.id, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name),
					);
				const { id: name } = d as { id?: B.Node | null };
				return name?.type === 'Identifier' ? [name.name] : [];
			}),
		);
	}

	run(): Shape | null {
		const { program } = this.file;
		const said = new Map<string, string>();
		for (const s of program.body) {
			if (s.type !== 'ExpressionStatement' || !this.take(s, said)) this.out.push(s);
		}
		if (!this.shape) return null;
		program.body = this.out;
		rewrite(program, (n) => {
			const name = exportedName(n);
			if (name && this.one && this.also.has(name))
				return this.also.get(name) ? id(this.one) : member(id(this.one), name);
			if (this.one && isWhole(n)) return id(this.one);
			const local = name ? said.get(name) : undefined;
			return local ? id(local) : undefined;
		});
		for (const [name, local] of this.moved) swapped(program, name, local);
		return { kind: this.shape, also: this.also };
	}

	/** `module.exports = ...` or `exports.total = ...`; false for any other statement. */
	private take(s: B.ExpressionStatement, said: Map<string, string>): boolean {
		let e = plain(s.expression);
		if (e.type !== 'AssignmentExpression' || e.operator !== '=') return false;
		const name = exportedName(e.left);
		if (name && this.one) {
			// `module.exports = Queue; module.exports.version = '1.2';`
			const value = plain(e.right);
			const isSelf = isWhole(value) || named(value, this.one);
			this.also.set(name, isSelf);
			if (!isSelf) this.out.push(s);
			return true;
		}
		if (name) {
			this.shape ??= 'named';
			if (name !== '__esModule') said.set(name, this.give(name, e.right, s));
			return true;
		}
		// `exports = module.exports = { ... }`
		if (named(e.left, 'exports') && e.right.type === 'AssignmentExpression') e = e.right;
		if (e.type !== 'AssignmentExpression' || !isWhole(e.left)) return false;
		const value = plain(e.right);
		if (!hasKeys(value)) {
			this.shape = 'one';
			// `module.exports = function make() { ... }`, and a class, are declarations of the file.
			const name = (value as B.FunctionExpression).id?.name;
			const isOwn = name !== undefined && !this.own.has(name);
			const kind = isOwn && /^(?:Function|Class)Expression$/.test(value.type);
			if (value.type === 'Identifier' && this.own.has(value.name)) this.one = value.name;
			else if (kind) this.one = name;
			else if (this.addsNames()) {
				this.one = this.names.fresh(moduleName(this.file.fileName) || 'lib');
				this.out.push(Object.assign(variable('const', this.one, e.right), { loc: s.loc }));
				e.right = id(this.one);
			}
			this.out.push({
				...{ type: 'ExportDefaultDeclaration', loc: s.loc },
				declaration: kind
					? { ...value, type: value.type.replace('Expression', 'Declaration') }
					: e.right,
			} as unknown as B.ExportDefaultDeclaration);
			return true;
		}
		this.shape = 'named';
		for (const p of value.properties) {
			const key = keyName(p) as string;
			const given =
				p.type === 'ObjectMethod'
					? ({ ...p, type: 'FunctionExpression', id: null } as unknown as B.Expression)
					: ((p as B.ObjectProperty).value as B.Expression);
			said.set(key, this.give(key, given, s));
		}
		return true;
	}

	/** Whether the file puts names on what it gives: `module.exports.version = ...`. */
	private addsNames(): boolean {
		return this.file.program.body.some((s) => {
			const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
			return e?.type === 'AssignmentExpression' && !!exportedName(e.left);
		});
	}

	/** Exports a value under a name; the name it has in this file. */
	private give(name: string, value: B.Expression, s: B.Statement): string {
		const at = plain(value);
		if (at.type === 'Identifier' && this.own.has(at.name)) {
			this.out.push(listed(at.name, name));
			return at.name;
		}
		const isFree = !this.own.has(name) && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name);
		const own = isFree ? name : this.names.fresh(name);
		this.own.add(own);
		if (!isFree && this.own.has(name) && own !== name) this.moved.set(name, own);
		const d =
			at.type === 'FunctionExpression'
				? ({ ...at, type: 'FunctionDeclaration', id: id(own) } as unknown as B.Statement)
				: at.type === 'ClassExpression'
					? ({ ...at, type: 'ClassDeclaration', id: id(own) } as unknown as B.Statement)
					: variable('const', own, value);
		this.out.push(Object.assign(d, { loc: s.loc }), listed(own, name));
		return own;
	}
}

const listed = (local: string, name: string): B.ExportNamedDeclaration =>
	({
		type: 'ExportNamedDeclaration',
		declaration: null,
		source: null,
		specifiers: [{ type: 'ExportSpecifier', local: id(local), exported: id(name) }],
	}) as unknown as B.ExportNamedDeclaration;

/** Writes the calls of `require` of a file as imports. */
function imports(
	{ program }: HandFile,
	shapes: ReadonlyMap<string, Shape>,
	all: ReadonlySet<string>,
	names: NameAllocator,
): void {
	const out: B.Statement[] = [];
	const whole = new Map<string, string>();
	const locals = new Map<string, string>();
	const add = (path: string, specifiers: B.Node[]): void => {
		out.push({
			...{ type: 'ImportDeclaration', importKind: 'value', attributes: [] },
			...{ source: { type: 'StringLiteral', value: path }, specifiers },
		} as unknown as B.ImportDeclaration);
	};
	const found = (path: string): Shape | undefined =>
		shapes.get(moduleName(path).toLowerCase() || '');
	const shapeOf = (path: string): Kind | undefined => found(path)?.kind;
	/** The name that stands for a whole module. */
	const module = (path: string, name?: string): string => {
		const known = whole.get(path);
		if (known && !name) return known;
		const local = name ?? names.fresh(moduleName(path) || 'lib');
		whole.set(path, local);
		locals.set(local, path);
		const type = shapeOf(path) === 'one' ? 'ImportDefaultSpecifier' : 'ImportNamespaceSpecifier';
		add(path, [{ type, local: id(local) } as B.Node]);
		return local;
	};
	const one = (path: string, name: string, local: string): void =>
		add(path, [{ type: 'ImportSpecifier', imported: id(name), local: id(local) } as B.Node]);
	program.body = program.body.flatMap((s): B.Statement[] => {
		const loaded = s.type === 'ExpressionStatement' ? required(s.expression) : null;
		if (loaded !== null && all.has(moduleName(loaded).toLowerCase())) {
			add(loaded, []);
			return [];
		}
		if (s.type !== 'VariableDeclaration') return [s];
		const left = s.declarations.flatMap((v): B.VariableDeclarator[] => {
			const path = required(v.init);
			if (path && shapeOf(path)) {
				const also = found(path)?.also;
				if (v.id.type === 'Identifier') module(path, v.id.name);
				else if (v.id.type === 'ObjectPattern' && also?.size) {
					// `const { Queue, version } = require('./queue');` of the one value and its names.
					v.id.properties = v.id.properties.filter((p) => {
						const isSelf = p.type === 'ObjectProperty' && also.get(keyName(p) ?? '');
						if (!isSelf || p.value.type !== 'Identifier') return true;
						module(path, p.value.name);
						return false;
					});
					const rest = v.id.properties;
					const of = rest.length ? module(path) : '';
					// (`Queue.version` is of the class; `Queue` by itself would be a value.)
					const parts = rest.map((p) =>
						p.type === 'ObjectProperty' && p.value.type === 'Identifier' && keyName(p)
							? { ...v, id: p.value, init: member(id(of), keyName(p) as string) }
							: null,
					);
					if (parts.every((p) => !!p)) return parts;
					v.init = id(of);
					return [v];
				} else if (v.id.type === 'ObjectPattern' && shapeOf(path) === 'named') {
					const parts = v.id.properties.map((p) =>
						p.type === 'ObjectProperty' && p.value.type === 'Identifier' && keyName(p)
							? { name: keyName(p) as string, local: p.value.name }
							: null,
					);
					if (!parts.every((p) => !!p)) return [v];
					for (const p of parts) one(path, p.name, p.local);
				} else return [v];
				return [];
			}
			// `const Basket = require('./lib').Basket;`
			const e = v.init && plain(v.init);
			const from = isMember(e) ? required(e.object) : null;
			const name = isMember(e)
				? keyName({ key: e.property, computed: e.computed } as unknown as B.Node)
				: null;
			if (from && name && v.id.type === 'Identifier' && found(from)?.also.get(name)) {
				module(from, v.id.name);
				return [];
			}
			if (!from || !name || v.id.type !== 'Identifier' || shapeOf(from) !== 'named') return [v];
			one(from, name, v.id.name);
			return [];
		});
		s.declarations = left;
		return left.length ? [s] : [];
	});
	rewrite(program, (n) => {
		const path = n.type === 'CallExpression' ? required(n) : null;
		if (path && shapeOf(path)) return id(module(path));
		// `Queue.default`, where the module says that this is `Queue` itself.
		if (!isMember(n) || n.object.type !== 'Identifier') return undefined;
		const { name } = n.object;
		const of = locals.get(name);
		const key = keyName({ key: n.property, computed: n.computed } as unknown as B.Node);
		return of && found(of)?.also.get(key ?? '') ? id(name) : undefined;
	});
	program.body.unshift(...out);
}

/** `var util = require('util');` is there for `util.inherits` alone: nothing uses it any more. */
export function withoutUtil({ program }: HandFile): void {
	program.body = program.body.filter((s) => {
		const [v, other] = s.type === 'VariableDeclaration' ? s.declarations : [];
		const e = v?.init && plain(v.init);
		if (!v || other || e?.type !== 'CallExpression' || !named(e.callee, 'require')) return true;
		const [path] = e.arguments;
		if (path?.type !== 'StringLiteral' || !/^(?:node:)?util$/.test(path.value)) return true;
		const name = v.id.type === 'Identifier' ? v.id.name : null;
		const isIt = (n: B.Node): n is B.Identifier => n.type === 'Identifier' && n.name === name;
		return !name || find(program, isIt).length > 1;
	});
}
