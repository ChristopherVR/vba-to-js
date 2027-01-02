// The class of the object a method is called on, as far as declarations tell it: annotations, `new`,
// `this`, fields and what methods give. For the passes that change a method and all of its calls.
import type * as B from '@babel/types';
import { annotationOf } from './annotations';
import type { Project } from './files';
import { ListItems } from './list-items';
import { find, isFunction, keyName, rewrite } from './rewrite';
import { Bindings, type Binding } from './steps/bindings';

export type Holder =
	| B.ClassDeclaration
	| B.ClassExpression
	| B.TSInterfaceDeclaration
	/** What only a reader that asks for objects gets: an object type, and a literal without a type. */
	| B.TSTypeLiteral
	| B.ObjectExpression;

const isHolder = (n: B.Node): n is Holder =>
	/^(?:ClassDeclaration|ClassExpression|TSInterfaceDeclaration)$/.test(n.type);

/** The name or the pattern that a declaration gives a value. */
const declaredBy = (n: B.Node | undefined): B.Node | undefined =>
	n?.type === 'VariableDeclarator' ? (n.id as B.Node) : n;

/** What a value is: an object of a class or interface, something else, or null for not known. */
type Found = Holder | 'other' | null;

const named = (list: readonly { readonly expression?: B.Node }[] | null | undefined): string[] =>
	(list ?? []).flatMap(({ expression: e }) => (e?.type === 'Identifier' ? [e.name] : []));

export const membersOf = (h: Holder): readonly B.Node[] =>
	h.type === 'ObjectExpression'
		? h.properties
		: h.type === 'TSTypeLiteral'
			? h.members
			: h.body.body;

const isObject = (n: B.Node): n is B.ObjectExpression | B.TSTypeLiteral =>
	n.type === 'ObjectExpression' || n.type === 'TSTypeLiteral';

export class Receivers {
	private readonly named = new Map<string, Holder>();
	private readonly bindings: Bindings[] = [];
	/** The class around each `this` and `super`. */
	private readonly selves = new Map<B.Node, Holder>();
	readonly holders: readonly Holder[];
	private readonly items: ListItems<Holder | 'other'> | null;

	constructor(
		private readonly project: Project,
		/** Whether objects without a class count as well. */
		private readonly objects = false,
	) {
		const all: Holder[] = [];
		for (const { program } of project.files) {
			this.bindings.push(new Bindings(program));
			// (An inner class comes after the one around it, and has its own `this`.)
			const isOne = (n: B.Node): n is Holder => isHolder(n) || (objects && isObject(n));
			for (const h of find(program, isOne)) {
				all.push(h);
				if ('id' in h && h.id) this.named.set(h.id.name, h);
				if (h.type === 'ObjectExpression') this.ofMethods(h);
				else if (h.type !== 'TSTypeLiteral')
					rewrite(h.body, (n) => {
						if (n.type === 'ThisExpression' || n.type === 'Super') this.selves.set(n, h);
						return undefined;
					});
			}
		}
		this.holders = all;
		this.items = objects
			? new ListItems(project, {
					typeOf: (e) => this.typeOf(e),
					typed: (t) => this.typed(t, null),
					of: (e, depth) => this.of(e, depth),
					startOf: (e) => {
						const node = e.type === 'Identifier' ? this.binding(e)?.node : null;
						return node?.type === 'VariableDeclarator' ? (node.init ?? null) : null;
					},
				})
			: null;
	}

	private binding(id: B.Node): Binding | null {
		for (const all of this.bindings) {
			const b = all.of(id);
			if (b) return b;
		}
		return null;
	}

	/** The type that is declared for a variable or a field, and what a variable starts with. */
	declaredAs(e: B.Node): { readonly type: B.TSType | null; readonly init: B.Node | null } {
		const node = e.type === 'Identifier' ? this.binding(e)?.node : null;
		// (`const [ann, bob] = users`: one of the items.)
		const isOne =
			node?.type === 'VariableDeclarator' && /^(?:Identifier|ArrayPattern)$/.test(node.id.type);
		return { type: this.typeOf(e), init: (isOne && node.init) || null };
	}

	/** The type that the declaration of a variable or a field says. */
	private typeOf(e: B.Node): B.TSType | null {
		if (e.type === 'Identifier') {
			const { node } = this.binding(e) ?? {};
			const at = node?.type === 'VariableDeclarator' ? node.id : node;
			const p = at?.type === 'TSParameterProperty' ? at.parameter : at;
			return annotationOf(p?.type === 'AssignmentPattern' ? p.left : p);
		}
		if (e.type !== 'MemberExpression' || e.computed) return null;
		const h = this.of(e.object, 1);
		const found =
			h && h !== 'other' ? this.declaring(h, keyName({ key: e.property } as B.Node) ?? '') : null;
		const m = found?.m;
		if (!m || (m.type === 'TSMethodSignature' && m.kind === 'method')) return null;
		return annotationOf(m.type === 'AssignmentPattern' ? m.left : m);
	}

	/** The `this` of an object's methods; an arrow has the one around the object. */
	private ofMethods(o: B.ObjectExpression): void {
		for (const m of o.properties)
			if (m.type === 'ObjectMethod')
				rewrite(m.body, (n) => {
					if (n.type === 'ThisExpression') this.selves.set(n, o);
					return undefined;
				});
	}

	classNamed(name: string): Holder | null {
		return this.named.get(name) ?? null;
	}

	/** Whether one has another above it. */
	extendsFrom(h: Holder, above: Holder, depth = 0): boolean {
		return (
			depth < 13 && this.bases(h).some((b) => b === above || this.extendsFrom(b, above, depth + 1))
		);
	}

	/** The classes and interfaces that one extends or implements. */
	bases(h: Holder): Holder[] {
		if (h.type === 'ObjectExpression' || h.type === 'TSTypeLiteral') return [];
		const names =
			h.type === 'TSInterfaceDeclaration'
				? named(h.extends)
				: [
						...(h.superClass?.type === 'Identifier' ? [h.superClass.name] : []),
						...named(h.implements as { expression?: B.Node }[]),
					];
		return names.flatMap((n) => this.named.get(n) ?? []);
	}

	of(e: B.Node, depth = 0): Found {
		if (depth > 12) return null;
		switch (e.type) {
			case 'ThisExpression':
				return this.selves.get(e) ?? null;
			case 'Super': {
				const own = this.selves.get(e);
				return (own && this.bases(own)[0]) ?? null;
			}
			case 'NewExpression':
				return e.callee.type === 'Identifier' ? (this.named.get(e.callee.name) ?? 'other') : null;
			case 'ArrayExpression':
			case 'StringLiteral':
			case 'TemplateLiteral':
				return 'other';
			case 'TSAsExpression':
				return this.typed(e.typeAnnotation, null);
			case 'TSNonNullExpression':
			case 'ParenthesizedExpression':
			case 'TSSatisfiesExpression':
				return this.of(e.expression, depth + 1);
			case 'Identifier':
				return this.variable(e, depth);
			case 'MemberExpression':
			case 'OptionalMemberExpression':
				if (e.computed && this.items) return this.items.one(e, depth);
				return this.member(e, depth, (m, own) =>
					m.type === 'ClassMethod' && m.kind === 'get'
						? this.result(m, own, depth)
						: m.type === 'TSMethodSignature' && m.kind === 'method'
							? null
							: this.said(m, own, depth),
				);
			case 'CallExpression':
			case 'OptionalCallExpression': {
				const c = e.callee;
				if (isFunction(c)) return this.objects ? this.result(c, null, depth) : null;
				if (c.type === 'Identifier') {
					const fn = this.project.functionNamed(c.name) ?? this.constant(c);
					return fn ? this.result(fn, null, depth) : c.name === 'String' ? 'other' : null;
				}
				if (c.type !== 'MemberExpression' && c.type !== 'OptionalMemberExpression') return null;
				return (
					this.member(c, depth, (m, own) => this.result(m, own, depth)) ??
					this.items?.one(e, depth) ??
					null
				);
			}
			case 'ObjectExpression':
				return this.objects ? e : null;
			case 'AwaitExpression':
				return this.of(e.argument, depth + 1);
			default:
				return null;
		}
	}

	/** The function that a constant holds. */
	private constant(c: B.Identifier): B.Node | null {
		if (!this.objects) return null;
		const node = this.binding(c)?.node;
		const init = node?.type === 'VariableDeclarator' ? node.init : null;
		return init && isFunction(init) ? init : null;
	}

	/** What a type of the objects asked for is: an object type, or several types at once. */
	private object(t: B.TSType, own: Holder | null): Found | undefined {
		if (!this.objects) return undefined;
		if (t.type === 'TSTypeLiteral') return t;
		if (t.type === 'TSIntersectionType') {
			const all = t.types.map((x) => this.typed(x, own));
			if (!all.every((h): h is Holder => !!h && h !== 'other')) return null;
			return { type: 'TSTypeLiteral', members: all.flatMap(membersOf) } as B.TSTypeLiteral;
		}
		if (t.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return undefined;
		const { name } = t.typeName;
		if (this.named.has(name)) return undefined;
		const [of] = t.typeParameters?.params ?? [];
		if (/^(?:Promise|Awaited|Readonly|Required)$/.test(name) && of)
			return this.typed(of as B.TSType, own);
		const alias = this.project.aliasNamed(name);
		return alias ? this.typed(alias, own) : undefined;
	}

	/** The member of a name, and the class it is found in. */
	declaring(h: Holder, name: string, depth = 0): { m: B.Node; own: Holder } | null {
		for (const m of membersOf(h)) {
			if (keyName(m) === name) return { m, own: h };
			if (m.type !== 'ClassMethod' || m.kind !== 'constructor') continue;
			for (const p of m.params) {
				const at = p.type === 'TSParameterProperty' ? p.parameter : null;
				const id = at?.type === 'AssignmentPattern' ? at.left : at;
				if (id?.type === 'Identifier' && id.name === name) return { m: at as B.Node, own: h };
			}
		}
		if (depth > 12) return null;
		for (const b of this.bases(h)) {
			const found = this.declaring(b, name, depth + 1);
			if (found) return found;
		}
		return null;
	}

	private typed(t: B.TSType | null, own: Holder | null): Found {
		if (!t) return null;
		if (t.type === 'TSThisType') return own;
		const object = this.object(t, own);
		if (object !== undefined) return object;
		if (t.type === 'TSParenthesizedType') return this.typed(t.typeAnnotation, own);
		if (t.type === 'TSUnionType') {
			const rest = t.types.filter((x) => !/^TS(?:Undefined|Null)Keyword$/.test(x.type));
			return rest.length === 1 ? this.typed(rest[0] as B.TSType, own) : null;
		}
		if (/^TS(?:Any|Unknown|Object)Keyword$/.test(t.type)) return null;
		if (t.type !== 'TSTypeReference') return 'other';
		if (t.typeName.type !== 'Identifier') return null;
		const { name } = t.typeName;
		return this.named.get(name) ?? (/^(?:Readonly)?(?:Array|Map|Set)$/.test(name) ? 'other' : null);
	}

	private said(m: B.Node, own: Holder | null, depth: number): Found {
		const at = m.type === 'AssignmentPattern' ? m.left : m;
		const t = annotationOf(at);
		if (t) return this.typed(t, own);
		const value = (m as B.ClassProperty).value ?? (m.type === 'AssignmentPattern' ? m.right : null);
		return value ? this.of(value, depth + 1) : null;
	}

	private variable(id: B.Identifier, depth: number): Found {
		const b = this.binding(id);
		const item =
			b && !annotationOf(declaredBy(b.node)) ? this.items?.variable(b.node, depth) : null;
		if (item) return declaredBy(b?.node)?.type === 'ObjectPattern' ? null : item;
		if (b?.kind === 'parameter') {
			const p = b.node.type === 'TSParameterProperty' ? b.node.parameter : b.node;
			if (p.type === 'ObjectPattern' && this.objects)
				return this.part(p, id.name, this.typed(annotationOf(p), null), depth);
			return p.type === 'Identifier' || p.type === 'AssignmentPattern'
				? this.said(p, null, depth)
				: null;
		}
		if (b?.kind !== 'variable' || b.node.type !== 'VariableDeclarator') return null;
		if (b.node.id.type === 'ObjectPattern' && this.objects) {
			const t = annotationOf(b.node.id);
			const from = t ? this.typed(t, null) : b.node.init ? this.of(b.node.init, depth + 1) : null;
			return this.part(b.node.id, id.name, from, depth);
		}
		if (b.node.id.type !== 'Identifier') return null;
		const t = annotationOf(b.node.id);
		if (t) return this.typed(t, null);
		return b.node.init ? this.of(b.node.init, depth + 1) : null;
	}

	/** What a name in a pattern takes out of an object. */
	private part(p: B.ObjectPattern, name: string, from: Found, depth: number): Found {
		if (!from || from === 'other') return null;
		for (const x of p.properties) {
			const key = x.type === 'ObjectProperty' ? keyName(x) : null;
			if (x.type !== 'ObjectProperty' || key === null) continue;
			const isOne = x.value.type === 'Identifier' && x.value.name === name;
			if (!isOne && x.value.type !== 'ObjectPattern') continue;
			const found = this.declaring(from, key);
			if (!found || (found.m.type === 'TSMethodSignature' && found.m.kind === 'method')) continue;
			const value =
				found.m.type === 'ClassMethod' && found.m.kind === 'get'
					? this.result(found.m, from, depth)
					: this.said(found.m, from, depth);
			if (isOne) return value;
			const inner = this.part(x.value as B.ObjectPattern, name, value, depth + 1);
			if (inner) return inner;
		}
		return null;
	}

	private member(
		e: B.MemberExpression | B.OptionalMemberExpression,
		depth: number,
		read: (m: B.Node, own: Holder) => Found,
	): Found {
		const h = e.computed ? null : this.of(e.object, depth + 1);
		if (!h || h === 'other') return null;
		const found = this.declaring(h, keyName({ key: e.property } as B.Node) ?? '');
		// (`return this` gives the object it was called on, not one of the class it is written in.)
		return found && read(found.m, h);
	}

	private result(f: B.Node, own: Holder | null, depth: number): Found {
		const t = (f as B.ClassMethod).returnType ?? (f as B.TSMethodSignature).typeAnnotation;
		if (t?.type === 'TSTypeAnnotation') return this.typed(t.typeAnnotation, own);
		const body = (f as B.ClassMethod).body as B.Node | undefined;
		if (!body) return null;
		if (this.objects && body.type !== 'BlockStatement') return this.of(body, depth + 1);
		const all = find(
			body,
			(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
			(n) => !/Function|Method$/.test(n.type),
		).map((r) =>
			r.argument?.type === 'ThisExpression'
				? own
				: r.argument
					? this.of(r.argument, depth + 1)
					: null,
		);
		return all.length && new Set(all).size === 1 ? (all[0] as Found) : null;
	}
}
