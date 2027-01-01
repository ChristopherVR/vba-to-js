// A copy of an object whose methods use `this`, where only its type is known: `{ ...this, n: 2 }` in
// a method, `{ ...shape, name }` of a parameter. The object is one of a class made for its literal
// (object-classes.ts), whose constructor takes every field, so the class makes the copy itself:
// `shape.copyWithName(name)` is `new ShapeClass(this.size, name)`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { annotate, annotationOf } from './annotations';
import type { Project } from './files';
import { nameOf } from './name-index';
import { assigned } from './object-copies';
import { membersOf, Receivers, type Holder } from './receivers';
import { call, copyOf, find, giveBack, block, id, keyName, member, rewrite, self } from './rewrite';

type Copy = { readonly of: B.Expression; readonly values: ReadonlyMap<string, B.Expression> };

/** Methods of texts, numbers and arrays that change nothing. */
const QUIET =
	/^(?:at|charAt|concat|every|filter|find|findIndex|flat|flatMap|get|has|includes|indexOf|join|keys|map|max|min|abs|floor|ceil|round|trunc|sqrt|padEnd|padStart|reduce|repeat|replace|slice|some|split|toFixed|toLowerCase|toString|toUpperCase|trim|values)$/;

/** `{ ...s, n: 1 }` and `Object.assign({}, s, { n: 1 })`: one source, and values for some keys. */
function copyIn(n: B.Node): Copy | null {
	const o = n.type === 'ObjectExpression' ? n : assigned(n);
	const [first, ...rest] = o?.properties ?? [];
	if (first?.type !== 'SpreadElement') return null;
	const values = new Map<string, B.Expression>();
	// (The second argument of `Object.assign` is a literal that is spread.)
	const all = rest.flatMap((p) =>
		p.type === 'SpreadElement' && p.argument.type === 'ObjectExpression'
			? p.argument.properties
			: [p],
	);
	for (const p of all) {
		const name = p.type === 'ObjectProperty' ? keyName(p) : null;
		if (p.type !== 'ObjectProperty' || name === null || values.has(name)) return null;
		values.set(name, p.value as B.Expression);
	}
	return { of: first.argument, values };
}

class CopiedObjects {
	private readonly receivers: Receivers;
	private readonly made = new Map<Holder, Map<string, string>>();
	private readonly literals: readonly B.ClassDeclaration[];

	constructor(private readonly project: Project) {
		this.receivers = new Receivers(project, true);
		this.literals = project
			.classes()
			.flatMap(({ node }) =>
				node.type === 'ClassDeclaration' && 'ofLiteral' in node.body ? [node] : [],
			);
	}

	apply(): void {
		if (!this.literals.length) return;
		const copies = new Map<B.Node, B.Node>();
		for (const { program } of this.project.files)
			rewrite(program, (n) => {
				const copy = copyIn(n);
				const made = copy && this.call(copy);
				if (made) copies.set(n, Object.assign(made, { loc: n.loc }));
			});
		for (const { program } of this.project.files)
			rewrite(program, (n) => {
				const made = copies.get(n);
				copies.delete(n);
				return made;
			});
	}

	private call({ of, values }: Copy): B.Expression | null {
		const holder = this.receivers.of(plain(of));
		if (!holder || holder === 'other' || holder.type === 'ObjectExpression') return null;
		const classes = this.classesOf(holder);
		const keys = [...values.keys()];
		if (!classes.length || !classes.every((c) => this.canCopy(c, keys))) return null;
		if (!this.isSettled([...values.values()], classes)) return null;
		const list = [...values.values()];
		const copy = call(member(of, this.methodOf(holder, classes, keys)), list);
		if (holder.type !== 'TSTypeLiteral') return copy;
		return {
			...{ type: 'TSAsExpression', expression: copy, typeAnnotation: copyOf(holder) },
		} as unknown as B.Expression;
	}

	/** The classes an object of a type can be of, when each of them was written for a literal. */
	private classesOf(h: Holder): readonly B.ClassDeclaration[] {
		if (h.type === 'ClassDeclaration') return this.literals.includes(h) ? [h] : [];
		if (h.type === 'TSInterfaceDeclaration') {
			const all = this.receivers.holders.filter((c) => this.receivers.extendsFrom(c, h));
			const isOurs = (c: Holder): c is B.ClassDeclaration =>
				this.literals.includes(c as B.ClassDeclaration);
			return all.every(isOurs) ? (all as B.ClassDeclaration[]) : [];
		}
		if (h.type !== 'TSTypeLiteral') return [];
		const needed = h.members.flatMap((m) =>
			'optional' in m && m.optional ? [] : [keyName(m) ?? ''],
		);
		if (!h.members.some((m) => m.type === 'TSMethodSignature')) return [];
		return this.literals.filter((c) => {
			const own = new Set(membersOf(c).map((m) => keyName(m)));
			return needed.every((name) => own.has(name));
		});
	}

	/** Whether the constructor is given all that the object has, the keys as well. */
	private canCopy(c: B.ClassDeclaration, keys: readonly string[]): boolean {
		const given = new Set(fieldsGiven(c));
		const members = membersOf(c);
		const isField = (m: B.Node): m is B.ClassProperty => m.type === 'ClassProperty';
		if (members.some((m) => m.type === 'ClassMethod' && /^[gs]et$/.test(m.kind))) return false;
		const fields = members.filter(isField);
		return (
			fields.every((f) => given.has(keyName(f) ?? '')) &&
			keys.every((k) => fields.some((f) => keyName(f) === k && f.accessibility !== 'private'))
		);
	}

	/**
	 * Whether working out the values leaves the object as it is: the copy is made after them, and
	 * JavaScript reads the object first.
	 */
	private isSettled(values: readonly B.Node[], classes: readonly B.ClassDeclaration[]): boolean {
		const changes = (n: B.Node): n is B.Node =>
			/^(?:AssignmentExpression|UpdateExpression|AwaitExpression|YieldExpression)$/.test(n.type);
		const asks = (n: B.Node): n is B.Node => {
			if (!/^(?:Optional)?CallExpression$|^NewExpression$/.test(n.type)) return false;
			const { callee: c } = n as B.CallExpression;
			return c.type !== 'MemberExpression' || !QUIET.test(nameOf(c.property) ?? '');
		};
		if (values.some((v) => find(v, changes).length)) return false;
		if (!values.some((v) => find(v, asks).length)) return true;
		const fields = new Set(classes.flatMap(fieldsGiven));
		const inside = new Set<B.Node>(classes.flatMap((c) => constructorsOf(c)));
		return !this.project.files.some(
			({ program }) =>
				find(
					program,
					(n): n is B.Node => {
						const at =
							n.type === 'AssignmentExpression'
								? n.left
								: n.type === 'UpdateExpression'
									? n.argument
									: null;
						if (at?.type !== 'MemberExpression') return false;
						const name = nameOf(at.property, at.computed);
						return name === null || fields.has(name);
					},
					(n) => inside.has(n),
				).length,
		);
	}

	/** The method that makes the copy, in each of the classes and in the interface. */
	private methodOf(
		h: Holder,
		classes: readonly B.ClassDeclaration[],
		keys: readonly string[],
	): string {
		const all = this.made.get(h) ?? new Map<string, string>();
		this.made.set(h, all);
		const found = all.get(keys.join());
		if (found) return found;
		const said = keys.map((k) => k.charAt(0).toUpperCase() + k.slice(1)).join('And');
		const name = this.project.names.fresh(keys.length ? `copyWith${said}` : 'copied');
		all.set(keys.join(), name);
		const isInterface = h.type === 'TSInterfaceDeclaration';
		const typeOf = (c: Holder, k: string): B.TSType | null =>
			annotationOf(membersOf(c).find((m) => keyName(m) === k));
		const paramsOf = (c: Holder): B.Identifier[] =>
			keys.map((k) => {
				const t = typeOf(isInterface ? h : c, k);
				return { ...id(`${k}Value`), ...annotate(t && copyOf(t)) } as B.Identifier;
			});
		const gives = (c: B.ClassDeclaration) =>
			reference(isInterface ? h.id.name : (c.id as B.Identifier).name);
		for (const c of classes)
			(c.body.body as B.Node[]).push({
				...{ type: 'ClassMethod', kind: 'method', static: false, computed: false },
				...{ key: id(name), params: paramsOf(c), returnType: gives(c) },
				body: block([
					giveBack({
						type: 'NewExpression',
						callee: id((c.id as B.Identifier).name),
						arguments: fieldsGiven(c).map((f) =>
							keys.includes(f) ? id(`${f}Value`) : member(self(), f),
						),
					} as unknown as B.Expression),
				]),
			} as unknown as B.ClassMethod);
		if (isInterface)
			h.body.body.push({
				...{ type: 'TSMethodSignature', kind: 'method', key: id(name), computed: false },
				...{ parameters: paramsOf(h), typeAnnotation: reference(h.id.name) },
			} as unknown as B.TSMethodSignature);
		return name;
	}
}

const reference = (name: string): B.TSTypeAnnotation =>
	({
		type: 'TSTypeAnnotation',
		typeAnnotation: { type: 'TSTypeReference', typeName: id(name) },
	}) as unknown as B.TSTypeAnnotation;

const constructorsOf = (c: B.ClassDeclaration): B.ClassMethod[] =>
	c.body.body.filter(
		(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
	);

/** The fields that the constructor of a literal's class sets, in the order of its parameters. */
function fieldsGiven(c: B.ClassDeclaration): string[] {
	const [made] = constructorsOf(c);
	if (!made) return [];
	const fields = new Map<string, string>();
	for (const s of made.body.body) {
		const e = s.type === 'ExpressionStatement' ? s.expression : null;
		if (e?.type !== 'AssignmentExpression' || e.left.type !== 'MemberExpression') continue;
		const from = nameOf(e.right);
		if (from) fields.set(from, nameOf(e.left.property) ?? '');
	}
	return made.params.map((p) => fields.get(nameOf(p) ?? '') ?? '');
}

export function copiedObjects(project: Project): void {
	new CopiedObjects(project).apply();
}
