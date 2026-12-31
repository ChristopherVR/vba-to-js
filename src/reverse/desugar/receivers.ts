// The class of the object a method is called on, as far as declarations tell it: annotations, `new`,
// `this`, fields and what methods give. For the passes that change a method and all of its calls.
import type * as B from '@babel/types';
import { annotationOf } from './annotations';
import type { Project } from './files';
import { find, keyName, rewrite } from './rewrite';
import { Bindings } from './steps/bindings';

export type Holder = B.ClassDeclaration | B.ClassExpression | B.TSInterfaceDeclaration;

const isHolder = (n: B.Node): n is Holder =>
	/^(?:ClassDeclaration|ClassExpression|TSInterfaceDeclaration)$/.test(n.type);

/** What a value is: an object of a class or interface, something else, or null for not known. */
type Found = Holder | 'other' | null;

const named = (list: readonly { readonly expression?: B.Node }[] | null | undefined): string[] =>
	(list ?? []).flatMap(({ expression: e }) => (e?.type === 'Identifier' ? [e.name] : []));

export const membersOf = (h: Holder): readonly B.Node[] => h.body.body;

export class Receivers {
	private readonly named = new Map<string, Holder>();
	private readonly bindings: Bindings[] = [];
	/** The class around each `this` and `super`. */
	private readonly selves = new Map<B.Node, Holder>();
	readonly holders: readonly Holder[];

	constructor(private readonly project: Project) {
		const all: Holder[] = [];
		for (const { program } of project.files) {
			this.bindings.push(new Bindings(program));
			// (An inner class comes after the one around it, and has its own `this`.)
			for (const h of find(program, isHolder)) {
				all.push(h);
				if (h.id) this.named.set(h.id.name, h);
				rewrite(h.body, (n) => {
					if (n.type === 'ThisExpression' || n.type === 'Super') this.selves.set(n, h);
					return undefined;
				});
			}
		}
		this.holders = all;
	}

	/** The classes and interfaces that one extends or implements. */
	bases(h: Holder): Holder[] {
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
				return this.member(e, depth, (m, own) =>
					m.type === 'ClassMethod' && m.kind === 'get'
						? this.result(m, own, depth)
						: this.said(m, own, depth),
				);
			case 'CallExpression':
			case 'OptionalCallExpression': {
				const c = e.callee;
				if (c.type === 'Identifier') {
					const fn = this.project.functionNamed(c.name);
					return fn ? this.result(fn, null, depth) : c.name === 'String' ? 'other' : null;
				}
				if (c.type !== 'MemberExpression' && c.type !== 'OptionalMemberExpression') return null;
				return this.member(c, depth, (m, own) => this.result(m, own, depth));
			}
			default:
				return null;
		}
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
		let b = null;
		for (const all of this.bindings) b ??= all.of(id) ?? null;
		if (b?.kind === 'parameter') {
			const p = b.node.type === 'TSParameterProperty' ? b.node.parameter : b.node;
			return p.type === 'Identifier' || p.type === 'AssignmentPattern'
				? this.said(p, null, depth)
				: null;
		}
		if (b?.kind !== 'variable' || b.node.type !== 'VariableDeclarator') return null;
		if (b.node.id.type !== 'Identifier') return null;
		const t = annotationOf(b.node.id);
		if (t) return this.typed(t, null);
		return b.node.init ? this.of(b.node.init, depth + 1) : null;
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
