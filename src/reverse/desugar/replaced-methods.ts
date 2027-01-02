// `store.dispatch = wrap(store.dispatch)`: a method that is given another function while the program
// runs. VBA cannot change a method, so the name becomes a field that holds a function. In a class the
// method stays under another name, and the field begins with a function that calls it.
import type * as B from '@babel/types';
import type { Project } from './files';
import { asSigned, isMember, memberName, Methods } from './methods';
import { membersOf, type Holder } from './receivers';
import { find, id, isFunction, keyName, member, self, typed } from './rewrite';
import { Signature, type Signed } from './signatures';
import { usesThis } from './object-members';
import { isBinding } from './bound-methods';

interface Member {
	readonly own: Holder;
	readonly m: Signed & B.Node;
}

const isClass = (h: Holder): h is B.ClassDeclaration | B.ClassExpression =>
	h.type === 'ClassDeclaration' || h.type === 'ClassExpression';

const isAssignment = (n: B.Node): n is B.AssignmentExpression =>
	n.type === 'AssignmentExpression' && n.operator === '=' && isMember(n.left);

class ReplacedMethods {
	constructor(
		private readonly project: Project,
		private readonly methods: Methods,
	) {}

	/** The functions that fields begin with. */
	readonly fields = new Set<B.Node>();

	apply(stores: readonly B.AssignmentExpression[]): void {
		const done = new Set<B.Node>();
		for (const n of stores) {
			const found = this.methods.of(n.left as B.MemberExpression);
			if (!found || done.has(found.m)) continue;
			const name = memberName(n.left as B.MemberExpression) as string;
			const all = this.family(found.own, name);
			for (const { m } of all) done.add(m);
			this.change(name, all);
		}
	}

	/** The method in every class and interface that extends or implements another that has it. */
	private family(own: Holder, name: string): Member[] {
		const { receivers } = this.methods;
		const near = new Set([own]);
		for (let size = 0; size !== near.size;) {
			size = near.size;
			for (const h of receivers.holders) {
				const isNear = [...near].some(
					(o) => receivers.extendsFrom(h, o) || receivers.extendsFrom(o, h),
				);
				if (isNear && receivers.declaring(h, name)) near.add(h);
			}
		}
		return [...near].flatMap((h) =>
			membersOf(h).flatMap((x) => {
				const m = keyName(x) === name ? asSigned(x) : null;
				return m ? [{ own: h, m }] : [];
			}),
		);
	}

	private change(name: string, all: readonly Member[]): void {
		const { receivers } = this.methods;
		const classes = all.filter(({ own }) => isClass(own));
		const made = classes.length ? this.project.names.fresh(`${name}Made`) : name;
		// (The fields are written before the names change: a field calls the method by its new one.)
		for (const { own, m } of all) {
			const signature = new Signature(this.project, m, own);
			if (!isClass(own)) this.asField(m, signature);
			else if (!classes.some((o) => o.own !== own && receivers.extendsFrom(own, o.own)))
				own.body.body.unshift({
					type: 'ClassProperty',
					key: id(name),
					value: signature.forward(member(self(), made)),
					static: false,
					computed: false,
					typeAnnotation: typed(signature.type()),
				} as unknown as B.ClassProperty);
		}
		for (const { own, m } of classes) {
			(m as B.ClassMethod).key = id(made);
			for (const e of find(own, isMember))
				if (e.object.type === 'Super' && memberName(e) === name) e.property = id(made);
		}
	}

	/** A method of an interface, or of an object, as a field. */
	private asField(m: Signed & B.Node, signature: Signature): void {
		// (`{ run: (x) => x }` has a field already.)
		if (isFunction(m) && m.type !== 'ObjectMethod' && !usesThis(m)) this.fields.add(m);
		if (m.type === 'TSMethodSignature') {
			const t = typed(signature.type());
			const { key, optional, loc } = m;
			for (const k of Object.keys(m)) delete (m as unknown as Record<string, unknown>)[k];
			Object.assign(m, { type: 'TSPropertySignature', key, optional, loc, typeAnnotation: t });
		} else if (m.type === 'ObjectMethod' && !usesThis(m)) {
			const { key, loc } = m;
			const value = { ...m, type: 'ArrowFunctionExpression', expression: false };
			for (const k of ['key', 'kind', 'computed']) delete (value as Record<string, unknown>)[k];
			this.fields.add(value as unknown as B.Node);
			for (const k of Object.keys(m)) delete (m as unknown as Record<string, unknown>)[k];
			Object.assign(m, { type: 'ObjectProperty', key, loc, value, computed: false });
		}
	}
}

/** Makes fields of the methods that the program gives another function; gives what objects begin with. */
export function replacedMethods(project: Project): ReadonlySet<B.Node> {
	const stores = project.files.flatMap(({ program }) => {
		const kept = new Set(find(program, isBinding).map((n) => n.expression as B.Node));
		return find(program, isAssignment).filter((n) => !kept.has(n));
	});
	if (!stores.length) return new Set();
	const replaced = new ReplacedMethods(project, new Methods(project));
	replaced.apply(stores);
	return replaced.fields;
}
