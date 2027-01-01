// How the values of an expression are reached: it is an object that steps through them, one that
// makes such an object (`[Symbol.iterator]`), something VBA walks itself (an array, a string, a
// Map), or one of these that only shows at run time.
import type * as B from '@babel/types';
import type { HandFile } from '../files';
import { find, isFunction, keyName } from '../rewrite';
import type { Binding } from './bindings';
import type { Model, Source } from './model';

export type Kind =
	/** `source` is null when it can be any of the project's. */
	| { readonly is: 'steps'; readonly source: Source | null }
	| { readonly is: 'iterable'; readonly cls: B.Class }
	| { readonly is: 'plain' }
	| { readonly is: 'maybe' };

const PLAIN: Kind = { is: 'plain' };
const MAYBE: Kind = { is: 'maybe' };
const STEPS: Kind = { is: 'steps', source: null };

/** The others (`IterableIterator`) can be a list of the library as well. */
const STEP_TYPES = /^(?:Async)?(?:Generator|Iterator)$/;
const PLAIN_TYPES = new Set([
	...['Array', 'ReadonlyArray', 'Map', 'ReadonlyMap', 'Set', 'ReadonlySet', 'WeakMap', 'WeakSet'],
	...['Record', 'Date', 'RegExp', 'Error', 'String', 'Number', 'TemplateStringsArray', ' RegExp'],
	...[' RegExpMatch', ' RegExpPlace', ' bigint'],
]);
/** Methods of the library whose result VBA walks. */
const LISTS = new Set([
	...['map', 'filter', 'slice', 'splice', 'concat', 'sort', 'reverse', 'flat', 'flatMap', 'fill'],
	...['split', 'keys', 'values', 'entries', 'matchAll', 'match', 'toSorted', 'toReversed', 'with'],
	...['toString', 'toUpperCase', 'toLowerCase', 'trim', 'join', 'repeat', 'padStart', 'padEnd'],
]);
const LIBRARY = new Set(['Object', 'Array', 'String', 'Math', 'JSON', 'Number', 'Date']);

export function join(kinds: readonly (Kind | null)[]): Kind | null {
	let out: Kind | null = null;
	for (const k of kinds) {
		if (!k) continue;
		if (!out) out = k;
		else if (out.is !== k.is) return MAYBE;
		else if (out.is === 'steps' && k.is === 'steps' && out.source !== k.source) out = STEPS;
		else if (out.is === 'iterable' && k.is === 'iterable' && out.cls !== k.cls) out = MAYBE;
	}
	return out;
}

/** The object that `Object.assign(object, ...)` or `Object.freeze(object)` gives back. */
function givesItself(e: B.Node): B.Node | null {
	if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
	const { object, property: p } = e.callee;
	if (object.type !== 'Identifier' || object.name !== 'Object' || p.type !== 'Identifier')
		return null;
	return /^(?:assign|freeze|seal|preventExtensions)$/.test(p.name)
		? (e.arguments[0] ?? null)
		: null;
}

export class Kinds {
	private readonly open = new Set<B.Node>();

	constructor(private readonly model: Model) {}

	/** Null when an expression is only itself again (a recursion). */
	of(file: HandFile, e: B.Node): Kind | null {
		switch (e.type) {
			case 'TSNonNullExpression':
			case 'ParenthesizedExpression':
			case 'TSAsExpression':
			case 'TSSatisfiesExpression':
			case 'TSTypeAssertion': {
				const inner = this.of(file, e.expression);
				return inner?.is === 'maybe' && 'typeAnnotation' in e && e.typeAnnotation
					? this.ofType(e.typeAnnotation as B.TSType)
					: inner;
			}
			case 'AwaitExpression':
				return this.of(file, e.argument);
			case 'ConditionalExpression':
				return join([this.of(file, e.consequent), this.of(file, e.alternate)]);
			case 'LogicalExpression':
				return join([this.of(file, e.left), this.of(file, e.right)]);
			case 'AssignmentExpression':
				return this.of(file, e.right);
			case 'ArrayExpression':
			case 'StringLiteral':
			case 'TemplateLiteral':
			case 'NumericLiteral':
			case 'BooleanLiteral':
			case 'ObjectExpression':
				return PLAIN;
			case 'NullLiteral':
				return null;
			case 'ThisExpression':
				return this.ofClass(this.classAround(file, e));
			case 'NewExpression': {
				if (e.callee.type !== 'Identifier') return MAYBE;
				const cls = this.model.classNamed(e.callee.name)?.node;
				return cls ? this.ofClass(cls) : PLAIN;
			}
			case 'Identifier':
				return this.typed(
					file,
					e,
					this.guarded(e, () => this.name(file, e)),
				);
			case 'CallExpression':
			case 'OptionalCallExpression':
				return this.typed(
					file,
					e,
					this.guarded(e, () => this.call(file, e)),
				);
			case 'MemberExpression':
			case 'OptionalMemberExpression':
				return this.typed(
					file,
					e,
					this.guarded(e, () => this.member(file, e)),
				);
			case 'FunctionExpression':
			case 'ArrowFunctionExpression':
				return PLAIN;
			default:
				return MAYBE;
		}
	}

	/** What the type of an expression says when its declaration does not. */
	private typed(file: HandFile, e: B.Node, kind: Kind | null): Kind | null {
		if (kind?.is !== 'maybe') return kind;
		const t = this.model.types.of(file, e);
		return t.type === 'TSAnyKeyword' || t.type === 'TSObjectKeyword' ? kind : this.ofType(t);
	}

	private guarded(e: B.Node, kind: () => Kind | null): Kind | null {
		if (this.open.has(e) || this.open.size > 200) return null;
		this.open.add(e);
		try {
			return kind();
		} finally {
			this.open.delete(e);
		}
	}

	ofType(t: B.TSType | null | undefined, depth = 0): Kind {
		if (!t || depth > 32) return MAYBE;
		switch (t.type) {
			case 'TSArrayType':
			case 'TSTupleType':
			case 'TSStringKeyword':
			case 'TSNumberKeyword':
			case 'TSBooleanKeyword':
			case 'TSLiteralType':
			case 'TSFunctionType':
			case 'TSTypeLiteral':
				return PLAIN;
			case 'TSParenthesizedType':
			case 'TSTypeOperator':
				return this.ofType(t.typeAnnotation, depth + 1);
			case 'TSUnionType':
				return (
					join(
						t.types
							.filter((x) => x.type !== 'TSNullKeyword' && x.type !== 'TSUndefinedKeyword')
							.map((x) => this.ofType(x, depth + 1)),
					) ?? MAYBE
				);
			case 'TSTypeReference': {
				const { typeName: n } = t;
				if (n.type !== 'Identifier') return MAYBE;
				const cls = this.model.classNamed(n.name)?.node;
				if (cls) return this.ofClass(cls);
				if (n.name === 'Promise') return this.ofType(t.typeParameters?.params[0], depth + 1);
				if (STEP_TYPES.test(n.name)) return STEPS;
				if (PLAIN_TYPES.has(n.name)) return PLAIN;
				const own = this.model.typeNamed(n.name);
				return own?.type === 'TSTypeAliasDeclaration'
					? this.ofType(own.typeAnnotation, depth + 1)
					: MAYBE;
			}
			default:
				return MAYBE;
		}
	}

	ofClass(cls: B.Class | null | undefined): Kind {
		if (!cls) return MAYBE;
		const source = cls.id ? this.model.iterator(cls.id.name) : undefined;
		if (source) return { is: 'steps', source };
		const { iterate, iterateAsync } = this.model.names;
		return (this.model.memberOf(cls, iterate) ?? this.model.memberOf(cls, iterateAsync))
			? { is: 'iterable', cls }
			: PLAIN;
	}

	/** The class whose member holds a node. */
	classAround(file: HandFile, e: B.Node): B.Class | null {
		for (const { node } of this.model.classes.filter((c) => c.file === file))
			if (find(node, (n): n is B.Node => n === e).length) return node;
		return null;
	}

	/** The class of the object an expression gives. */
	classOf(file: HandFile, e: B.Node): B.Class | null {
		if (e.type === 'ThisExpression') return this.classAround(file, e);
		if (e.type === 'NewExpression' && e.callee.type === 'Identifier')
			return this.model.classNamed(e.callee.name)?.node ?? null;
		if (e.type === 'TSNonNullExpression' || e.type === 'ParenthesizedExpression')
			return this.classOf(file, e.expression);
		if (e.type === 'TSAsExpression') return this.classOfType(e.typeAnnotation);
		const given = givesItself(e);
		if (given) return this.classOf(file, given);
		if (e.type !== 'Identifier') return null;
		const b = this.model.scope(file).of(e);
		const at = b && this.model.declaration(file, b);
		if (!at) return null;
		const typed = annotation(at.binding);
		if (typed) return this.classOfType(typed);
		const { node } = at.binding;
		return node.type === 'VariableDeclarator' && node.init && node.init !== e
			? this.guarded2(node, () => this.classOf(at.file, node.init as B.Node))
			: null;
	}

	/** The type of `this` where a node stands. */
	ownerType(file: HandFile, e: B.Node): B.TSType {
		const name = this.classAround(file, e)?.id?.name;
		return (
			name
				? { type: 'TSTypeReference', typeName: { type: 'Identifier', name } }
				: { type: 'TSAnyKeyword' }
		) as B.TSType;
	}

	private guarded2<T>(n: B.Node, value: () => T): T | null {
		if (this.open.has(n)) return null;
		this.open.add(n);
		try {
			return value();
		} finally {
			this.open.delete(n);
		}
	}

	private classOfType(t: B.TSType | null | undefined): B.Class | null {
		if (t?.type === 'TSUnionType')
			return t.types.map((x) => this.classOfType(x)).find((c) => c) ?? null;
		return t?.type === 'TSTypeReference' && t.typeName.type === 'Identifier'
			? (this.model.classNamed(t.typeName.name)?.node ?? null)
			: null;
	}

	private name(file: HandFile, e: B.Identifier): Kind | null {
		if (e.name === 'undefined') return null;
		const b = this.model.scope(file).of(e);
		const at = b && this.model.declaration(file, b);
		return at ? this.binding(at.file, at.binding) : MAYBE;
	}

	/** What a variable or a parameter holds. */
	binding(file: HandFile, b: Binding): Kind | null {
		return this.guarded(b.node, () => {
			if (b.kind !== 'variable' && b.kind !== 'parameter') return PLAIN;
			const typed = annotation(b);
			if (b.kind === 'parameter') return typed ? this.ofType(typed) : MAYBE;
			const { node } = b;
			if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || b.header)
				return typed ? this.ofType(typed) : MAYBE;
			// What it is given says more than its type (`const it: Iterator<number> = count()`).
			const given: (Kind | null)[] = node.init ? [this.of(file, node.init)] : [];
			for (const { parent, write } of b.uses) {
				if (!write) continue;
				given.push(parent.type === 'AssignmentExpression' ? this.of(file, parent.right) : MAYBE);
			}
			const all = join(given);
			if (all?.is === 'plain' && node.init && stepped(b) && LISTED.test(calledName(node.init))) {
				// `const it = names.values(); it.next()`: the list is given steps of its own.
				this.model.wrapped.add(node);
				return STEPS;
			}
			return typed && (!all || all.is === 'maybe') ? this.ofType(typed) : (all ?? MAYBE);
		});
	}

	private call(file: HandFile, e: B.CallExpression | B.OptionalCallExpression): Kind | null {
		const { callee } = e;
		if (callee.type === 'Identifier') {
			const b = this.model.scope(file).of(callee);
			const at = b && this.model.declaration(file, b);
			if (!at) return callee.name === 'String' ? PLAIN : MAYBE;
			const { node } = at.binding;
			const f = node.type === 'VariableDeclarator' ? node.init : node;
			return f && isFunction(f) ? this.result(at.file, f) : MAYBE;
		}
		if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression')
			return isFunction(callee) ? this.result(file, callee) : MAYBE;
		if (
			callee.property.type === 'Identifier' &&
			!callee.computed &&
			[this.model.names.iterate, this.model.names.iterateAsync].includes(callee.property.name)
		) {
			const of = this.of(file, callee.object);
			if (of?.is !== 'iterable') return STEPS;
		}
		if (callee.computed || callee.property.type === 'PrivateName') {
			const cls = this.classOf(file, callee.object);
			const key = callee.property.type === 'PrivateName' ? callee.property.id.name : null;
			const m = cls && key && this.model.memberOf(cls, key);
			return m && isFunction(m) ? this.result(file, m) : MAYBE;
		}
		const { name } = callee.property as B.Identifier;
		const given = givesItself(e);
		if (given) return this.of(file, given);
		if (callee.object.type === 'Identifier' && LIBRARY.has(callee.object.name)) return PLAIN;
		const members = this.members(file, callee.object, name);
		if (members.length)
			return join(members.map((m) => (isFunction(m.node) ? this.result(m.file, m.node) : MAYBE)));
		return LISTS.has(name) ? PLAIN : MAYBE;
	}

	/** The members a call or a read can reach: the class's, or those of that name anywhere. */
	private members(
		file: HandFile,
		object: B.Node,
		name: string,
	): { file: HandFile; node: B.Node }[] {
		const cls = this.classOf(file, object);
		const places = this.model.classes;
		if (cls) {
			const m = this.model.memberOf(cls, name);
			const place = m && places.find((c) => c.node.body.body.includes(m));
			return place ? [{ file: place.file, node: m }] : [];
		}
		// An array's `values()` is the library's, whatever a class of the project calls its own.
		if (this.of(file, object)?.is === 'plain') return [];
		return places.flatMap((c) =>
			c.node.body.body.filter((m) => keyName(m) === name).map((node) => ({ file: c.file, node })),
		);
	}

	/** What a call of a function gives. */
	result(file: HandFile, f: B.Function): Kind | null {
		return this.guarded(f, () => {
			const source = this.model.source(f);
			if (source) return source.lazy ? { is: 'steps', source } : PLAIN;
			if (f.body.type !== 'BlockStatement') return this.of(file, f.body);
			const given = join(
				find(
					f.body,
					(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
					(n) => !isFunction(n),
				).map((r) => (r.argument ? this.of(file, r.argument) : null)),
			);
			const t = f.returnType?.type === 'TSTypeAnnotation' ? f.returnType.typeAnnotation : null;
			return t && (!given || given.is === 'maybe') ? this.ofType(t) : (given ?? MAYBE);
		});
	}

	private member(file: HandFile, e: B.MemberExpression | B.OptionalMemberExpression): Kind | null {
		const name = e.property.type === 'PrivateName' ? e.property.id.name : null;
		if (e.computed || (e.property.type !== 'Identifier' && name === null)) return MAYBE;
		const key = name ?? (e.property as B.Identifier).name;
		const kinds = this.members(file, e.object, key).map(({ file: at, node }) => {
			if (node.type !== 'ClassProperty' && node.type !== 'ClassPrivateProperty')
				return node.type === 'ClassMethod' && node.kind === 'get' ? this.result(at, node) : MAYBE;
			const t = node.typeAnnotation;
			const typed = t?.type === 'TSTypeAnnotation' ? this.ofType(t.typeAnnotation) : null;
			return typed ?? (node.value ? this.of(at, node.value) : MAYBE);
		});
		if (kinds.length) return join(kinds);
		const parameter = this.parameterField(this.classOf(file, e.object), key);
		return parameter ? this.ofType(parameter) : MAYBE;
	}

	/** The type of a field the constructor declares (`constructor(private xs: number[])`). */
	private parameterField(cls: B.Class | null, name: string): B.TSType | null {
		for (const m of cls?.body.body ?? [])
			for (const p of m.type === 'ClassMethod' && m.kind === 'constructor' ? m.params : []) {
				if (p.type !== 'TSParameterProperty') continue;
				const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
				if (own.type === 'Identifier' && own.name === name) return typeOn(own);
			}
		return null;
	}
}

const LISTED = /^(?:values|keys|entries|matchAll)$/;

/** Whether `e` is a call of a method that gives an iterator over a list. */
export const isListed = (e: B.Node): boolean => LISTED.test(calledName(e));

const calledName = (e: B.Node): string =>
	e.type === 'CallExpression' &&
	e.callee.type === 'MemberExpression' &&
	e.callee.property.type === 'Identifier'
		? e.callee.property.name
		: '';

const stepped = (b: Binding): boolean =>
	b.uses.some(
		({ parent, id }) =>
			parent.type === 'MemberExpression' &&
			parent.object === id &&
			parent.property.type === 'Identifier' &&
			parent.property.name === 'next',
	);

const typeOn = (n: B.Node): B.TSType | null => {
	const t = (n as B.Identifier).typeAnnotation;
	return t?.type === 'TSTypeAnnotation' ? t.typeAnnotation : null;
};

/** The name or the pattern that declares a variable or a parameter. */
export function declaring(b: Binding): B.Node {
	const { node } = b;
	if (node.type === 'VariableDeclarator') return node.id;
	const own = node.type === 'TSParameterProperty' ? node.parameter : node;
	return own.type === 'AssignmentPattern' ? own.left : own;
}

/** The type a variable or a parameter is declared with. */
export function annotation(b: Binding): B.TSType | null {
	const own = declaring(b);
	return own.type === 'Identifier' || own.type === 'RestElement' ? typeOn(own) : null;
}
