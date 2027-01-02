// `class Registry extends Map<string, number>`: a VBA class cannot be a Dictionary or an array, so
// it holds one in a field. Here the class gets the field, its constructor fills it, and `super.set`
// goes to it. The writer sends what the program asks of a Registry, and the class does not have
// itself, to the field too (substitutes/held-collections.ts).
import type * as B from '@babel/types';
import type { ClassPlace, Project } from './files';
import { membersOf } from './parts';
import { keyword } from './support-call';
import { Receivers } from './receivers';
import { copyOf, find, id, keyName, member, rewrite, run, self, store } from './rewrite';

export type CollectionKind = 'Map' | 'Set' | 'Array';

export interface HeldCollection {
	readonly kind: CollectionKind;
	/** The field that holds it. */
	readonly field: string;
}

/** The classes that hold a collection, by lower-case name. */
export type Collections = ReadonlyMap<string, HeldCollection>;

const KINDS: Readonly<Record<string, CollectionKind>> = {
	Map: 'Map',
	WeakMap: 'Map',
	Set: 'Set',
	WeakSet: 'Set',
	Array: 'Array',
};

/** What fills the collection with the arguments the constructor was given. */
const FILL: Readonly<Record<CollectionKind, (name: string, field: string, set: string) => string>> =
	{
		Map: (name, _field, set) =>
			`private ${name}(entries: any): void { if (entries) for (const entry of entries) ${set}(entry[0], entry[1]); }`,
		Set: (name, _field, set) =>
			`private ${name}(entries: any): void { if (entries) for (const entry of entries) ${set}(entry); }`,
		Array: (name, field) =>
			`private ${name}(given: any[]): void {
				if (given.length === 1 && typeof given[0] === 'number') this.${field} = new Array(given[0]);
				else this.${field} = given.slice();
			}`,
	};

type Call = B.CallExpression | B.NewExpression;

/** What gives the collection itself back. */
const ADDS: Readonly<Record<CollectionKind, string | null>> = {
	Map: 'set',
	Set: 'add',
	Array: null,
};

const isSuperCall = (n: B.Node): n is B.CallExpression =>
	n.type === 'CallExpression' && n.callee.type === 'Super';

const constructorIn = (members: B.ClassBody['body']): B.ClassMethod | undefined =>
	members.find((m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor');

const constructorOf = ({ node }: ClassPlace): B.ClassMethod | undefined =>
	constructorIn(node.body.body);

/** TypeScript gives fields their values once `super(...)` is done, which may have changed them. */
const fieldValues = ({ node }: ClassPlace): B.Statement[] =>
	node.body.body.flatMap((m) => {
		const name = m.type === 'ClassProperty' && !m.static && m.value ? keyName(m) : null;
		const value = (m as B.ClassProperty).value as B.Expression;
		return name === null ? [] : [run(store(member(self(), name), copyOf(value)))];
	});

const declares = ({ node }: ClassPlace, name: string): boolean =>
	node.body.body.some((m) => !(m as { static?: boolean }).static && keyName(m) === name);

export class CollectionClasses {
	private readonly held = new Map<string, HeldCollection>();
	private readonly byName: ReadonlyMap<string, ClassPlace>;

	constructor(
		private readonly project: Project,
		private readonly classes: readonly ClassPlace[],
	) {
		this.byName = new Map(classes.map((c) => [c.name, c]));
	}

	apply(): Collections {
		const roots = new Map<string, ClassPlace[]>();
		for (const c of this.classes) {
			const root = this.line(c).at(-1);
			const kind = root && this.kindOf(root);
			if (root && kind) roots.set(root.name, [...(roots.get(root.name) ?? []), c]);
		}
		for (const [name, family] of roots) this.root(this.byName.get(name) as ClassPlace, family);
		return this.held;
	}

	private kindOf({ node }: ClassPlace): CollectionKind | null {
		const base = node.superClass;
		return base?.type === 'Identifier' && !this.byName.has(base.name)
			? (KINDS[base.name] ?? null)
			: null;
	}

	/** A class and those it extends, the first one last. */
	private line(c: ClassPlace): ClassPlace[] {
		const out: ClassPlace[] = [];
		for (let at: ClassPlace | undefined = c; at && !out.includes(at);) {
			out.push(at);
			const base: B.Node | null | undefined = at.node.superClass;
			at = base?.type === 'Identifier' ? this.byName.get(base.name) : undefined;
		}
		return out;
	}

	private root(root: ClassPlace, family: readonly ClassPlace[]): void {
		const kind = this.kindOf(root) as CollectionKind;
		const { node, file } = root;
		const field = this.project.names.fresh('items');
		for (const c of family) this.held.set(c.name.toLowerCase(), { kind, field });
		this.project.note(
			file,
			node.superClass as B.Node,
			`A VBA class cannot extend ${kind}: ${root.name} holds one in ${field}, and what it does not have itself is asked of ${field}${kind === 'Array' ? ' (map, filter and slice give a plain array)' : ''}`,
		);
		for (const c of family) this.superUses(c, field, kind, family);

		if (this.isChained(family, ADDS[kind]))
			node.body.body.push(...this.adder(ADDS[kind] as string, field));

		// `new Registry(entries)`, where no constructor of the program takes them.
		const plain = new Set(
			family.filter((c) => this.line(c).every((x) => !constructorOf(x))).map((c) => c.name),
		);
		const made: Call[] = [];
		for (const { program } of this.project.files)
			made.push(
				...find(
					program,
					(n): n is B.NewExpression =>
						n.type === 'NewExpression' &&
						n.callee.type === 'Identifier' &&
						plain.has(n.callee.name),
				),
			);
		// `super(entries)` that reaches the collection.
		for (const c of family)
			if (
				this.line(c)
					.slice(1)
					.every((x) => !constructorOf(x))
			)
				made.push(...find(constructorOf(c), isSuperCall));
		const isFilled = made.some((n) => n.arguments.length > 0);
		const fill = this.project.names.fresh(`${field}Fill`);
		if (kind === 'Array')
			for (const n of made)
				if (n.arguments.length)
					n.arguments = [
						{ type: 'ArrayExpression', elements: n.arguments } as unknown as B.ArrayExpression,
					];

		const type = {
			type: 'TSTypeReference',
			typeName: id(kind),
			...(node.superTypeParameters
				? { typeParameters: copyOf(node.superTypeParameters) }
				: kind === 'Array' && {
						typeParameters: { type: 'TSTypeParameterInstantiation', params: [keyword('Any')] },
					}),
		} as B.TSTypeReference;
		const members = membersOf(
			`${field}: any = ${kind === 'Array' ? '[]' : `new ${kind}()`};`,
			node,
		);
		(members[0] as B.ClassProperty).typeAnnotation = {
			type: 'TSTypeAnnotation',
			typeAnnotation: type,
		} as B.TSTypeAnnotation;
		const own = constructorOf(root);
		if (isFilled) {
			const add = kind === 'Set' ? 'add' : 'set';
			const set = family.some((c) => declares(c, add)) ? `this.${add}` : `this.${field}.${add}`;
			// A subclass may replace `set`, which its base then has too.
			if (set === `this.${add}` && !declares(root, add)) members.push(...this.adder(add, field));
			members.push(...membersOf(FILL[kind](fill, field, set), node));
			if (!own)
				members.push(
					...membersOf(
						kind === 'Array'
							? `constructor(given?: any[]) { if (given) this.${fill}(given); }`
							: `constructor(entries?: Iterable<any>) { if (entries) this.${fill}(entries); }`,
						node,
					),
				);
		}
		const again = isFilled ? fieldValues(root) : [];
		if (own)
			own.body.body = own.body.body.flatMap((s) => {
				const e = s.type === 'ExpressionStatement' ? s.expression : null;
				if (!e || !isSuperCall(e)) return [s];
				e.callee = member(self(), fill);
				return e.arguments.length > 0 ? [s, ...again] : [];
			});
		else if (isFilled && family.some((c) => declares(c, kind === 'Set' ? 'add' : 'set')))
			constructorIn(members)?.body.body.push(...again);
		node.body.body.unshift(...members);
		node.superClass = null;
		node.superTypeParameters = null;
	}

	/** Whether `registry.set(k, v)` is used for the registry it gives back: the class gets a `set` then. */
	private isChained(family: readonly ClassPlace[], add: string | null): boolean {
		if (!add || family.some((c) => declares(c, add))) return false;
		const all = new Set<B.Node>(family.map((c) => c.node));
		const receivers = (this.receivers ??= new Receivers(this.project, true));
		let isUsed = false;
		for (const { program } of this.project.files)
			rewrite(program, (n, parent) => {
				if (isUsed || n.type !== 'CallExpression' || parent?.type === 'ExpressionStatement') return;
				const { callee: f } = n;
				if (f.type !== 'MemberExpression' || keyName({ key: f.property } as B.Node) !== add) return;
				if (/^(?:ThisExpression|Super)$/.test(f.object.type)) return;
				isUsed = all.has(receivers.of(f.object) as B.Node);
			});
		return isUsed;
	}

	private receivers: Receivers | null = null;

	private adder(add: string, field: string): B.ClassBody['body'] {
		return membersOf(
			add === 'add'
				? `add(value: any): this { this.${field}.add(value); return this; }`
				: `set(key: any, value: any): this { this.${field}.set(key, value); return this; }`,
		);
	}

	/** `super.set(k, v)` is `this.items.set(k, v)`, unless a class in between has a `set`. */
	private superUses(
		c: ClassPlace,
		field: string,
		kind: CollectionKind,
		family: readonly ClassPlace[],
	): void {
		const bases = this.line(c).slice(1);
		rewrite(c.node.body, (n, parent) => {
			const m = n.type === 'CallExpression' ? n.callee : n;
			if (m.type !== 'MemberExpression') return;
			const name = m.property.type === 'Identifier' && !m.computed ? m.property.name : null;
			// `return this.set(k, v)` of a class that has no `set` of its own gives the object back too.
			const isOwn = m.object.type === 'ThisExpression' && n !== m && name === ADDS[kind];
			if (m.object.type !== 'Super' && !(isOwn && !family.some((f) => declares(f, name ?? ''))))
				return;
			if (name === null || bases.some((b) => declares(b, name))) return;
			m.object = member(self(), field);
			// Both give the object back.
			if (n === m || !['set', 'add'].includes(name) || parent?.type === 'ExpressionStatement')
				return;
			return { type: 'SequenceExpression', expressions: [n, self()] } as B.SequenceExpression;
		});
	}
}
