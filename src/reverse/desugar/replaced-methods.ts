// `store.dispatch = wrap(store.dispatch)`: a method that is given another function while the program
// runs. VBA cannot change a method, so the name becomes a field that holds a function. In a class the
// method stays under another name, and the field begins with a function that calls it.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { asSigned, isMember, memberName, Methods } from './methods';
import { membersOf, type Holder } from './receivers';
import { find, id, isFunction, keyName, member, self, typed } from './rewrite';
import { StoredNames } from './stored-names';
import { Signature, type Signed } from './signatures';
import { usesThis, type Replaced } from './object-members';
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
	) {
		this.names = new StoredNames(project, methods);
	}

	private readonly names: StoredNames;

	/** The functions that fields begin with. */
	readonly fields = new Set<B.Node>();

	private keep(f: B.Node): void {
		(f as Replaced).isReplaced = true;
		this.fields.add(f);
	}

	apply(stores: readonly B.AssignmentExpression[]): void {
		const done = new Set<B.Node>();
		for (const n of stores) {
			const to = n.left as B.MemberExpression;
			const found = this.methods.of(to);
			const targets = found
				? [{ own: found.own, name: memberName(to) as string }]
				: this.names.of(to);
			for (const { own, name } of targets) {
				const m = this.methods.in(own, name);
				if (!m || done.has(m.m)) continue;
				const all = this.family(m.own, name);
				for (const x of all) done.add(x.m);
				this.change(name, all);
			}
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
			if (own.type === 'ObjectExpression' && m.type === 'ObjectMethod' && usesThis(m))
				this.beside(own, m, signature);
			else if (!isClass(own)) this.asField(m, signature);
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

	/** The method of an object keeps its `this` under another name, which the field begins with. */
	private beside(o: B.ObjectExpression, m: B.ObjectMethod, signature: Signature): void {
		const variable = this.variableOf(o);
		const name = keyName(m);
		if (variable === null || name === null) return;
		const made = this.project.names.fresh(`${name}Made`);
		const value = signature.forward(member(id(variable), made));
		this.keep(value);
		const { loc } = m;
		o.properties.splice(o.properties.indexOf(m), 0, {
			...{ type: 'ObjectProperty', key: id(name), value, computed: false, shorthand: false, loc },
		} as B.ObjectProperty);
		Object.assign(m, { key: id(made), unlisted: true });
	}

	/** The constant that holds an object. */
	private variableOf(o: B.ObjectExpression): string | null {
		for (const { program } of this.project.files)
			for (const d of find(
				program,
				(n): n is B.VariableDeclarator => n.type === 'VariableDeclarator',
			))
				if (d.init && plain(d.init) === o && d.id.type === 'Identifier')
					return this.methods.isSteady(d.id) ? d.id.name : null;
		return null;
	}

	/** A method of an interface, or of an object, as a field. */
	private asField(m: Signed & B.Node, signature: Signature): void {
		// (`{ run: (x) => x }` has a field already.)
		if (isFunction(m) && m.type !== 'ObjectMethod' && !usesThis(m)) this.keep(m);
		if (m.type === 'TSMethodSignature') {
			const t = typed(signature.type());
			const { key, optional, loc } = m;
			for (const k of Object.keys(m)) delete (m as unknown as Record<string, unknown>)[k];
			Object.assign(m, { type: 'TSPropertySignature', key, optional, loc, typeAnnotation: t });
		} else if (m.type === 'ObjectMethod' && !usesThis(m)) {
			const { key, loc } = m;
			const value = { ...m, type: 'ArrowFunctionExpression', expression: false };
			for (const k of ['key', 'kind', 'computed']) delete (value as Record<string, unknown>)[k];
			this.keep(value as unknown as B.Node);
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
