// The methods of a program by the objects they are called on, for the passes that change what a method
// is where nothing calls it (method-values.ts, bound-methods.ts, replaced-methods.ts).
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { annotationOf } from './annotations';
import type { Project } from './files';
import { membersOf, Receivers, type Holder } from './receivers';
import { find, isFunction, keyName, rewrite } from './rewrite';
import type { Signed } from './signatures';
import { Bindings, type Binding } from './steps/bindings';

export type Access = B.MemberExpression | B.OptionalMemberExpression;

/** A method, and the class, interface or object that has it. */
export interface Method {
	readonly m: Signed & B.Node;
	readonly own: Holder;
	/** Whether an object can be without it: `close?(): void`. */
	readonly optional: boolean;
}

/** What lists, texts and the like have too: a name that says nothing of its object. */
const LIBRARY = new Set(
	[Array, String, Number, Map, Set, Date, RegExp, Promise, Function, Object].flatMap((c) =>
		Object.getOwnPropertyNames(c.prototype),
	),
);

export const isMember = (n: B.Node | null | undefined): n is Access =>
	n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression';

export const memberName = (n: Access): string | null =>
	n.computed ? null : keyName({ key: n.property } as unknown as B.Node);

/** The method a member is, not a field that holds a function. */
export function asSigned(m: B.Node): (Signed & B.Node) | null {
	if (m.type === 'TSMethodSignature') return m.kind === 'method' ? m : null;
	if (m.type === 'ClassMethod' || m.type === 'TSDeclareMethod' || m.type === 'ClassPrivateMethod')
		return m.kind === 'method' && !m.static ? (m as B.ClassMethod) : null;
	if (m.type === 'ObjectMethod') return m.kind === 'method' ? m : null;
	if (m.type !== 'ObjectProperty' || !isFunction(m.value)) return null;
	return m.value;
}

const method = (m: Signed & B.Node, own: Holder): Method => ({
	...{ m, own, optional: (m as { optional?: boolean | null }).optional === true },
});

/** `typeof v === 'function'` of a variable. */
const asksType = (n: B.Node): n is B.BinaryExpression =>
	n.type === 'BinaryExpression' &&
	n.left.type === 'UnaryExpression' &&
	n.left.operator === 'typeof' &&
	n.left.argument.type === 'Identifier' &&
	n.right.type === 'StringLiteral' &&
	n.right.value === 'function';

export class Methods {
	readonly receivers: Receivers;
	private readonly files: readonly Bindings[];
	/** The methods of each name; null for a name that is that of a field too. */
	private readonly byName = new Map<string, Method | null>();

	constructor(private readonly project: Project) {
		this.receivers = new Receivers(project, true);
		this.files = project.files.map((f) => new Bindings(f.program));
		for (const own of this.receivers.holders)
			for (const x of membersOf(own)) {
				const name = keyName(x);
				if (name === null) continue;
				const m = asSigned(x);
				// (A function that a plain object holds is called in the same way.)
				if (m && x.type === 'ObjectProperty') continue;
				const known = this.byName.get(name);
				if (!m || known === null) this.byName.set(name, null);
				else {
					const mine = method(m, own);
					this.byName.set(name, known && !mine.optional ? known : mine);
				}
			}
	}

	/** The method a member expression names. */
	of(e: Access): Method | null {
		const name = memberName(e);
		if (name === null) return null;
		const on = this.prototype(e.object) ?? this.receivers.of(e.object);
		if (on === 'other') return null;
		if (!on) return LIBRARY.has(name) ? null : (this.byName.get(name) ?? null);
		return this.in(on, name);
	}

	/** Whether an object of which nothing is known is asked for a name that some class has as a method. */
	mayHave(e: Access): boolean {
		const name = memberName(e);
		if (name === null || LIBRARY.has(name) || !this.byName.has(name)) return false;
		if (this.prototype(e.object) || this.receivers.of(e.object)) return false;
		// (One that an interface may leave out has a form of its own: optional-members.ts.)
		if (this.byName.get(name)?.optional) return false;
		return this.receivers.holders.some((h) => /^Class/.test(h.type) && !!this.in(h, name));
	}

	/** The method that objects of a class have by a name. */
	in(own: Holder, name: string): Method | null {
		const found = this.receivers.declaring(own, name);
		const m = found && asSigned(found.m);
		return m ? method(m, found.own) : null;
	}

	/** Whether the program has a method of a name that functions have too: `call`. */
	isOwn(e: Access, name: string): boolean {
		return !!this.of(e) || (this.byName.has(name) && !this.receivers.of(e.object));
	}

	isReflect(e: B.Node): boolean {
		return e.type === 'Identifier' && e.name === 'Reflect' && !this.binding(e);
	}

	/** The class whose methods `C.prototype` has. */
	prototype(e: B.Node): Holder | null {
		if (!isMember(e) || memberName(e) !== 'prototype' || e.object.type !== 'Identifier')
			return null;
		return this.receivers.classNamed(e.object.name);
	}

	/** A name that the program knows before it runs: `Names.step`, `Symbol.iterator`, `KEY`. */
	private isConstant(key: B.Node): boolean {
		if (/Literal$/.test(key.type)) return key.type !== 'TemplateLiteral' || !key.expressions.length;
		const b = this.binding(isMember(key) && !key.computed ? key.object : key);
		if (isMember(key) && !key.computed && key.object.type === 'Identifier' && !b) return true;
		// (Not `const [head] = path.split('.')`.)
		const isWhole = b?.node.type === 'VariableDeclarator' && b.node.id.type === 'Identifier';
		const init = isWhole && b.node.init ? plain(b.node.init) : null;
		if (isMember(key))
			return !key.computed && (b?.kind === 'other' || init?.type === 'ObjectExpression');
		return b?.kind === 'import' || (!!init && /Literal$|^CallExpression$/.test(init.type));
	}

	/** `shape[name]` of an object of a class, where only the running program knows the name. */
	isFoundByName(e: Access): boolean {
		const key = plain(e.property);
		if (!e.computed || e.object.type === 'Super' || this.isConstant(key)) return false;
		const on = this.receivers.of(e.object);
		if (!on || on === 'other') return false;
		// (`this[this.length - 1]` is an item, as that of a class which extends Array.)
		if (key.type === 'BinaryExpression' && key.operator !== '+') return false;
		return /^Class/.test(on.type) || this.isActing(on);
	}

	/** `o[name]` of an object of which nothing is known. */
	isUnknown(e: Access): boolean {
		if (!this.project.files.some((f) => f.untyped)) return false;
		return e.computed && !this.isConstant(plain(e.property)) && !this.receivers.of(e.object);
	}

	/**
	 * Whether the program asks if values are functions, and has objects with methods: what `o[name]`
	 * gives may be such a method then, `if (typeof v === 'function') v = v.call(data);`.
	 */
	get asksForFunctions(): boolean {
		this.asking ??=
			this.receivers.holders.some((h) => this.isActing(h)) &&
			this.project.files.some(({ program }) =>
				find(program, asksType).some(
					(n) => this.binding(plain((n.left as B.UnaryExpression).argument))?.kind !== 'parameter',
				),
			);
		return this.asking;
	}

	private asking: boolean | null = null;

	/** Whether a key is a place in a list: `i - 1`, or the counter of a loop. */
	isPlace(key: B.Node, depth = 0): boolean {
		const e = plain(key);
		if (e.type === 'BinaryExpression') return e.operator !== '+' || this.isPlace(e.left, depth + 1);
		if (e.type === 'NumericLiteral' || e.type === 'UpdateExpression') return true;
		const { node } = (e.type === 'Identifier' && this.binding(e)) || {};
		if (node?.type !== 'VariableDeclarator' || node.id.type !== 'Identifier') return false;
		return !!node.init && depth < 4 && this.isPlace(node.init, depth + 1);
	}

	/** An object with methods, which is one of a class in VBA. */
	private isActing(on: Holder): on is B.ObjectExpression {
		return on.type === 'ObjectExpression' && on.properties.some((p) => p.type === 'ObjectMethod');
	}

	/** Whether what `o[name]` gives may be a function that a field holds, and no method. */
	holdsFunctions(e: Access): boolean {
		const on = this.receivers.of(e.object);
		return !!on && on !== 'other' && this.isActing(on);
	}

	binding(e: B.Node): Binding | null {
		for (const all of this.files) {
			const b = all.of(e);
			if (b) return b;
		}
		return null;
	}

	/** Names that a pass has made for values that stay what they are. */
	readonly steady = new Set<B.Node>();

	/** Whether reading an expression later gives the same object. */
	isSteady(e: B.Node): boolean {
		if (this.steady.has(e)) return true;
		if (/^(?:ThisExpression|NumericLiteral|StringLiteral|BooleanLiteral|NullLiteral)$/.test(e.type))
			return true;
		if (e.type === 'Identifier') {
			const b = this.binding(e);
			return !!b && b.uses.every((u) => !u.write);
		}
		const name = e.type === 'MemberExpression' ? memberName(e) : null;
		return (
			name !== null && !this.given().has(name) && this.isSteady((e as B.MemberExpression).object)
		);
	}

	private changed: Set<string> | null = null;

	/** The names of the fields that something other than a constructor gives a value. */
	private given(): ReadonlySet<string> {
		if (this.changed) return this.changed;
		const out = new Set<string>();
		const note = (n: B.Node, parent: B.Node | null, key: string): void => {
			const isStore =
				(parent?.type === 'AssignmentExpression' && key === 'left') ||
				parent?.type === 'UpdateExpression';
			if (isStore && isMember(n)) out.add(memberName(n) ?? '');
		};
		for (const { program } of this.project.files)
			rewrite(program, (n, parent, key) => {
				note(n, parent, key);
				return n.type === 'ClassMethod' && n.kind === 'constructor' ? false : undefined;
			});
		return (this.changed = out);
	}

	/** What a value takes, when it is a function without an object. */
	signatureOf(e: B.Node): Signed | null {
		if (isFunction(e)) return e;
		if (e.type === 'Identifier') {
			const { node } = this.binding(e) ?? {};
			if (node?.type === 'FunctionDeclaration') return node;
			if (node?.type === 'VariableDeclarator')
				return this.functionType(annotationOf(node.id)) ?? this.literal(node.init);
			return node ? this.functionType(annotationOf(node)) : null;
		}
		const name = isMember(e) ? memberName(e) : null;
		const on = name !== null && this.receivers.of((e as Access).object);
		const found = on && on !== 'other' ? this.receivers.declaring(on, name as string) : null;
		if (!found) return null;
		return (
			this.functionType(annotationOf(found.m)) ?? this.literal((found.m as B.ClassProperty).value)
		);
	}

	private literal(e: B.Node | null | undefined): Signed | null {
		const f = e && plain(e);
		return f && isFunction(f) ? f : null;
	}

	private functionType(t: B.TSType | null, depth = 0): Signed | null {
		if (t?.type === 'TSFunctionType') return t;
		if (t?.type === 'TSParenthesizedType') return this.functionType(t.typeAnnotation, depth);
		if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier' || depth > 9) return null;
		if (t.typeParameters) return null;
		return this.functionType(this.project.aliasNamed(t.typeName.name), depth + 1);
	}
}
