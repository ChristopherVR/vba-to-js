// A copy of an object that has methods: `{ ...base, n: 2 }` and `Object.assign({}, base, { n: 2 })`.
// An object literal with methods is an object of a class, which has no keys to copy. Where the
// program shows what `base` is, the copy says so itself: `{ n: 2, name: base.name, hi() { ... } }`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { declared, moduleName, type HandFile, type Project } from './files';
import { nameOf } from './name-index';
import { asMethod, usesThis } from './object-members';
import { optionsIn, optionsSaid, partsByType } from './option-copies';
import { copyOf, find, id, keyName, member, rewrite } from './rewrite';
import { Bindings, type Binding } from './steps/bindings';

type Property = B.ObjectExpression['properties'][number];

/** What an object is known to have: for each name, the property that a copy gets. */
type Shape = ReadonlyMap<string, () => Property>;

const isAccessor = (p: B.Node | undefined): boolean =>
	p?.type === 'ObjectMethod' && p.kind !== 'method';

const property = (name: string, value: B.Expression): Property =>
	({
		...{ type: 'ObjectProperty', key: id(name), value, computed: false, shorthand: false },
	}) as unknown as Property;

/** Whether leaving an expression out changes nothing but its value. */
const isQuiet = (p: Property): boolean =>
	p.type === 'ObjectMethod' ||
	(p.type === 'ObjectProperty' &&
		/^(?:Identifier|ThisExpression|MemberExpression|\w+Literal|\w*FunctionExpression)$/.test(
			p.value.type,
		));

/** `Object.assign({ a }, b, c)` as `{ a, ...b, ...c }`. */
export function assigned(n: B.Node): B.ObjectExpression | null {
	if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return null;
	if (nameOf(n.callee.object) !== 'Object' || nameOf(n.callee.property) !== 'assign') return null;
	const [to, ...from] = n.arguments;
	if (to?.type !== 'ObjectExpression' || from.some((a) => a.type === 'SpreadElement')) return null;
	return {
		...{ type: 'ObjectExpression', loc: n.loc },
		properties: [
			...to.properties,
			...from.map((argument) => ({ type: 'SpreadElement', argument, loc: argument.loc })),
		],
	} as B.ObjectExpression;
}

/** A method that says `this`. */
const isOwn = (p: B.Node): boolean => p.type === 'ObjectMethod' && usesThis(p);

/** The names that a copy gives other values after a source. */
const functionsAfter = (o: B.ObjectExpression, source: B.Node): ReadonlySet<string> =>
	new Set(
		o.properties
			.slice(o.properties.indexOf(source as Property) + 1)
			.flatMap((p) => (p.type === 'SpreadElement' ? [] : [keyName(p) ?? ''])),
	);

class ObjectCopies {
	private readonly names = new Map<HandFile, Bindings>();

	constructor(private readonly project: Project) {
		for (const f of project.files) this.names.set(f, new Bindings(f.program));
	}

	apply(): void {
		for (const file of this.project.files)
			rewrite(file.program, (n) => {
				const o = n.type === 'ObjectExpression' ? n : assigned(n);
				if (!o?.properties.some((p) => p.type === 'SpreadElement')) return undefined;
				return this.written(file, o) ?? undefined;
			});
	}

	/** The copy with each property written out, if one of its sources has methods. */
	private written(file: HandFile, o: B.ObjectExpression): B.ObjectExpression | null {
		const all = new Map<string, Property[]>();
		let acts = false;
		let replaced: ReadonlySet<string> = new Set();
		const add = (name: string, p: Property): boolean => {
			const before = all.get(name) ?? [];
			if (isAccessor(p) && before.length && before.every(isAccessor)) before.push(p);
			else if (!before.every(isQuiet)) return false;
			else all.set(name, [p]);
			return true;
		};
		for (const p of o.properties) {
			if (p.type !== 'SpreadElement') {
				const name = keyName(p);
				if (name === null || !add(name, p)) return null;
				continue;
			}
			const names = this.names.get(file);
			let shape = this.shapeOf(file, p.argument);
			const isMethod = (make: () => Property): boolean => make().type === 'ObjectMethod';
			if (!shape || ![...shape.values()].some(isMethod)) {
				const after = functionsAfter(o, p);
				const byType = partsByType(this.project, names, p.argument, after);
				if (byType) replaced = after;
				shape = byType ?? shape;
			}
			const isOwnMethod = (name: string): boolean =>
				(all.get(name) ?? []).some((q) => q.type === 'ObjectMethod');
			const options = shape
				? null
				: (optionsIn(this.project, names, p.argument) ??
					(file.untyped && [...all.keys()].some(isOwnMethod)
						? optionsSaid(this.project, names, file.program, p.argument, isOwnMethod)
						: null));
			if (options) {
				if ([...options.names].some((name) => !all.has(name) && !options.always.has(name)))
					return null;
				for (const name of options.names) {
					if (!all.has(name)) {
						add(name, property(name, member(p.argument as B.Expression, name)));
						continue;
					}
					const [before, ...more] = all.get(name) ?? [];
					const made = before && !more.length ? options.merged(name, before) : null;
					if (!made) return null;
					all.set(name, [made]);
				}
				acts ||= options.methods.size > 0 || o.properties.some((x) => isOwn(x));
				continue;
			}
			if (!shape) return null;
			for (const [name, make] of shape) {
				const made = make();
				acts ||= made.type === 'ObjectMethod' || replaced.has(name);
				if (!add(name, made)) return null;
			}
		}
		return acts ? { ...o, properties: [...all.values()].flat() } : null;
	}

	private shapeOf(file: HandFile, e: B.Node, depth = 0): Shape | null {
		const at = plain(e);
		if (depth > 9) return null;
		if (at.type === 'ObjectExpression') {
			const out = new Map<string, () => Property>();
			for (const p of at.properties) {
				const name = p.type === 'SpreadElement' ? null : keyName(p);
				if (name === null || isAccessor(p) || out.has(name)) return null;
				out.set(name, () => p);
			}
			return out;
		}
		if (at.type !== 'Identifier') return null;
		const found = this.literal(file, at);
		if (!found || !this.isWhole(found.home, found.binding, found.object)) return null;
		const { home, object } = found;
		const read = (name: string) => () => property(name, member(id(at.name), name));
		const out = new Map<string, () => Property>();
		for (const p of object.properties) {
			if (p.type === 'SpreadElement') {
				const inner = this.shapeOf(home, p.argument, depth + 1);
				if (!inner) return null;
				for (const [name, make] of inner)
					out.set(name, make().type === 'ObjectMethod' ? make : read(name));
				continue;
			}
			const name = keyName(p);
			if (name === null) return null;
			const method =
				p.type === 'ObjectMethod' ? p : p.value.type === 'FunctionExpression' ? asMethod(p) : null;
			if (!method || isAccessor(method)) {
				// (What only a setter takes is undefined where it is read.)
				const isRead = object.properties.some(
					(q) => keyName(q) === name && !(q.type === 'ObjectMethod' && q.kind === 'set'),
				);
				out.set(name, isRead ? read(name) : () => property(name, id('undefined')));
				continue;
			}
			if (!this.canMove(home, method, home !== file)) return null;
			out.set(name, () => copyOf(method));
		}
		return out;
	}

	/** The object literal that a constant is. */
	private literal(
		file: HandFile,
		name: B.Identifier,
	): { home: HandFile; binding: Binding; object: B.ObjectExpression } | null {
		const own = this.names.get(file)?.of(name);
		const isImport = own?.kind === 'import';
		const from = isImport ? this.exported(own) : null;
		const [home, binding] = isImport ? (from ?? []) : [file, own];
		if (!home || binding?.node.type !== 'VariableDeclarator') return null;
		if (binding.uses.some((u) => u.write) || binding.node.id.type !== 'Identifier') return null;
		const init = binding.node.init && plain(binding.node.init);
		const object = init && (assigned(init) ?? init);
		return object?.type === 'ObjectExpression' ? { home, binding, object } : null;
	}

	/** The variable of another file that an import names. */
	private exported({ node }: Binding): [HandFile, Binding] | null {
		if (node.type !== 'ImportSpecifier') return null;
		const name = nameOf(node.imported);
		for (const file of this.project.files)
			for (const s of file.program.body) {
				if (s.type !== 'ImportDeclaration' || !s.specifiers.includes(node)) continue;
				const source = moduleName(`${s.source.value}.ts`).toLowerCase();
				const homes = this.project.files.filter(
					(f) => moduleName(f.fileName).toLowerCase() === source,
				);
				if (homes.length !== 1) return null;
				const home = homes[0] as HandFile;
				for (const d of home.program.body.map((x) => declared(x))) {
					if (d.type !== 'VariableDeclaration') continue;
					const v = d.declarations.find((x) => nameOf(x.id) === name);
					const b = v && this.names.get(home)?.of(v.id);
					if (b) return [home, b];
				}
			}
		return null;
	}

	/** Whether nothing adds to the object or gives it another method. */
	private isWhole(home: HandFile, b: Binding, o: B.ObjectExpression): boolean {
		const data = new Set<string>();
		for (const p of o.properties) {
			if (!isAccessor(p))
				if (p.type !== 'ObjectProperty' || p.value.type === 'FunctionExpression') continue;
			const name = keyName(p);
			if (name !== null) data.add(name);
		}
		const hasSpread = o.properties.some((p) => p.type === 'SpreadElement');
		const all = this.names.get(home);
		return !find(home.program, (n): n is B.AssignmentExpression => {
			if (n.type !== 'AssignmentExpression' || n.left.type !== 'MemberExpression') return false;
			const { object, property: p, computed } = n.left;
			if (object.type !== 'Identifier' || all?.of(object) !== b) return false;
			const name = nameOf(p, computed);
			return name === null || (!hasSpread && !data.has(name));
		}).length;
	}

	/** Whether the code of a method means the same where the copy is made. */
	private canMove(home: HandFile, m: B.ObjectMethod, isAway: boolean): boolean {
		if (m.generator || find(m, (n): n is B.Super => n.type === 'Super').length) return false;
		const all = this.names.get(home);
		const isName = (n: B.Node): n is B.Identifier => n.type === 'Identifier';
		const inside = new Set<B.Node>(find(m, (_): _ is B.Node => true));
		const free = new Map<string, Binding>();
		for (const n of find(m, isName)) {
			const b = all?.of(n);
			if (b && !inside.has(b.node)) free.set(n.name, b);
		}
		if (!free.size) return true;
		// (A name that another variable of the file has too may mean that one there.)
		return (
			!isAway &&
			find(home.program, isName).every((n) => {
				const b = free.get(n.name);
				const own = b && all?.of(n);
				return !own || own === b;
			})
		);
	}
}

export function objectCopies(project: Project): void {
	new ObjectCopies(project).apply();
}
