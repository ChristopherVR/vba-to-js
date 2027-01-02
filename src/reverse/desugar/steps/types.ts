// The type a field gets that takes the place of a local. A type that says nothing outside the
// function (a type parameter), or that VBA has no single word for, is `any`.
import type * as B from '@babel/types';
import type { HandFile } from '../files';
import { copyOf, isFunction, keyName } from '../rewrite';
import { annotation, declaring } from './kinds';
import type { Binding } from './bindings';
import type { Model } from './model';

const keyword = (type: string): B.TSType => ({ type }) as B.TSType;
export const ANY = keyword('TSAnyKeyword');
const NUMBER = keyword('TSNumberKeyword');
const STRING = keyword('TSStringKeyword');
const BOOLEAN = keyword('TSBooleanKeyword');
const FUNCTION = { type: 'TSTypeReference', typeName: { type: 'Identifier', name: 'Function' } };

const NUMERIC = new Set(['-', '*', '/', '%', '**', '|', '&', '^', '<<', '>>', '>>>']);
const TEXTS = new Set([
	...['toUpperCase', 'toLowerCase', 'trim', 'join', 'charAt', 'padStart', 'padEnd', 'repeat'],
	...['toFixed', 'toString', 'substring'],
]);
const COUNTS = new Set(['indexOf', 'lastIndexOf', 'charCodeAt', 'search', 'getTime']);
const DICTS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet']);

export const isAny = (t: B.TSType): boolean => t.type === 'TSAnyKeyword';

export class FieldTypes {
	constructor(private readonly model: Model) {}

	/** A declared type, as a field of a class can have it. */
	safe(t: B.TSType | null | undefined, depth = 0): B.TSType {
		if (!t || depth > 16) return ANY;
		switch (t.type) {
			case 'TSNumberKeyword':
			case 'TSStringKeyword':
			case 'TSBooleanKeyword':
			case 'TSObjectKeyword':
			case 'TSFunctionType':
			case 'TSTypeLiteral':
				return copyOf(t);
			case 'TSParenthesizedType':
			case 'TSTypeOperator':
				return this.safe(t.typeAnnotation, depth + 1);
			case 'TSArrayType':
				return { ...t, elementType: this.safe(t.elementType, depth + 1) };
			case 'TSLiteralType':
				return t.literal.type === 'StringLiteral'
					? STRING
					: t.literal.type === 'NumericLiteral'
						? NUMBER
						: ANY;
			case 'TSUnionType': {
				// An object that may be null is still that object, and so is one of a class that may be
				// undefined: a list that is shared, mostly.
				const there = t.types.filter((x) => !/^TS(?:Undefined|Null)Keyword$/.test(x.type));
				const object = there.length === 1 ? this.safe(there[0], depth + 1) : ANY;
				const isMissing = t.types.some((x) => x.type === 'TSUndefinedKeyword');
				if (object.type === 'TSTypeReference' && (!isMissing || this.isOwn(object))) return object;
				const all = t.types.map((x) => this.safe(x, depth + 1));
				const [first] = all;
				return first && all.every((x) => x.type === first.type && /Keyword$/.test(x.type))
					? first
					: ANY;
			}
			case 'TSTypeReference': {
				if (t.typeName.type !== 'Identifier') return ANY;
				const { name } = t.typeName;
				const [only] = t.typeParameters?.params ?? [];
				if (name === 'Array' || name === 'ReadonlyArray')
					return { type: 'TSArrayType', elementType: this.safe(only, depth + 1) } as B.TSArrayType;
				if (name === 'Promise') return this.safe(only, depth + 1);
				if (DICTS.has(name) || name === 'ReadonlyMap' || name === 'ReadonlySet') return copyOf(t);
				if (this.model.classNamed(name)) return named(name);
				const own = this.model.typeNamed(name);
				if (!own || own.typeParameters) return ANY;
				return own.type === 'TSTypeAliasDeclaration'
					? this.safe(own.typeAnnotation, depth + 1)
					: named(name);
			}
			default:
				return ANY;
		}
	}

	/** The type of a variable: the one it is declared with, else that of what it is given. */
	variable(file: HandFile, b: Binding, depth = 0): B.TSType {
		const typed = annotation(b);
		if (typed) {
			const t = this.safe(typed);
			// (A record that may be left out is no object then.)
			const isOptional = b.node.type === 'Identifier' && b.node.optional === true;
			return isOptional && t.type === 'TSTypeReference' && !this.isOwn(t) ? ANY : t;
		}
		if (depth > 8) return ANY;
		const { node } = b;
		const pattern = declaring(b);
		if (pattern.type === 'ObjectPattern') {
			// `{ lo }: { lo: number }`
			const whole = (pattern.typeAnnotation as B.TSTypeAnnotation | null | undefined)
				?.typeAnnotation;
			const p = pattern.properties.find(
				(x) =>
					x.type === 'ObjectProperty' && x.value.type === 'Identifier' && x.value.name === b.name,
			);
			const key = p && keyName(p);
			return (whole && key && this.record(this.safe(whole), key)) || ANY;
		}
		if (b.kind === 'function') return FUNCTION as B.TSType;
		if (b.kind === 'parameter')
			return node.type === 'AssignmentPattern' && node.left.type === 'Identifier'
				? this.of(file, node.right, depth + 1)
				: ANY;
		if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier') return ANY;
		if (b.header && !node.init) return this.item(file, b.loop, depth);
		if (!node.init) return ANY;
		const first = this.of(file, node.init, depth + 1);
		if (isAny(first) || !/Keyword$/.test(first.type)) return first;
		// One that is later given something else is a Variant.
		const same = b.uses.every(({ parent, write }) => {
			if (!write || parent.type === 'UpdateExpression') return true;
			if (parent.type !== 'AssignmentExpression') return false;
			if (parent.operator !== '=' && parent.operator !== '+=')
				return first.type === 'TSNumberKeyword';
			if (parent.operator === '+=' && first.type === 'TSStringKeyword') return true;
			return this.of(file, parent.right, depth + 1).type === first.type;
		});
		return same ? first : ANY;
	}

	/** Whether a type names a class of the program. */
	private isOwn(t: B.TSTypeReference): boolean {
		return t.typeName.type === 'Identifier' && !!this.model.classNamed(t.typeName.name);
	}

	/** The type of what `for (const x of xs)` gives. */
	private item(file: HandFile, loop: B.Node | null, depth: number): B.TSType {
		if (loop?.type !== 'ForOfStatement') return ANY;
		const said = this.values(file, loop.right);
		if (said && !isAny(said)) return said;
		const list = this.of(file, loop.right, depth + 1);
		if (list.type === 'TSStringKeyword') return STRING;
		return list.type === 'TSArrayType' ? list.elementType : ANY;
	}

	/** The type of the values an expression says it gives (`Iterable<number>`). */
	private values(file: HandFile, e: B.Expression): B.TSType | null {
		const callee = e.type === 'CallExpression' ? e.callee : e;
		if (callee.type !== 'Identifier') return null;
		const b = this.model.scope(file).of(callee);
		const at = b && this.model.declaration(file, b)?.binding;
		if (!at) return null;
		const f = at.node.type === 'VariableDeclarator' ? at.node.init : at.node;
		let t = e === callee ? annotation(at) : null;
		if (e !== callee && f && isFunction(f) && f.returnType?.type === 'TSTypeAnnotation')
			t = f.returnType.typeAnnotation;
		if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
		return /^(?:Async)?(?:Generator|Iterator|IterableIterator|Iterable)$/.test(t.typeName.name)
			? this.safe(t.typeParameters?.params[0])
			: null;
	}

	/** The type of an expression, as far as its form tells. */
	of(file: HandFile, e: B.Node, depth = 0): B.TSType {
		if (depth > 32) return ANY;
		const inner = (x: B.Node): B.TSType => this.of(file, x, depth + 1);
		switch (e.type) {
			case 'NumericLiteral':
			case 'UpdateExpression':
				return NUMBER;
			case 'StringLiteral':
			case 'TemplateLiteral':
				return STRING;
			case 'BooleanLiteral':
				return BOOLEAN;
			case 'RegExpLiteral':
				return named(' RegExp');
			case 'ArrowFunctionExpression':
			case 'FunctionExpression':
				return FUNCTION as B.TSType;
			case 'ParenthesizedExpression':
			case 'AwaitExpression':
				return inner(e.type === 'AwaitExpression' ? e.argument : e.expression);
			case 'TSNonNullExpression':
				return inner(e.expression);
			case 'TSAsExpression':
			case 'TSTypeAssertion':
				return this.safe(e.typeAnnotation);
			case 'UnaryExpression':
				if (e.operator === '!') return BOOLEAN;
				return e.operator === '-' || e.operator === '+' || e.operator === '~'
					? NUMBER
					: e.operator === 'typeof'
						? STRING
						: ANY;
			case 'BinaryExpression': {
				if (e.operator !== '+') return NUMERIC.has(e.operator) ? NUMBER : BOOLEAN;
				const sides = [inner(e.left), inner(e.right)].map((t) => t.type);
				if (sides.includes('TSStringKeyword')) return STRING;
				return sides.every((t) => t === 'TSNumberKeyword') ? NUMBER : ANY;
			}
			case 'ConditionalExpression': {
				const [a, b] = [inner(e.consequent), inner(e.alternate)];
				return a.type === b.type && /Keyword$/.test(a.type) ? a : ANY;
			}
			case 'ArrayExpression': {
				const items = e.elements.map((x) => (x && x.type !== 'SpreadElement' ? inner(x) : ANY));
				const [first] = items;
				const one =
					first && /Keyword$/.test(first.type) && items.every((t) => t.type === first.type);
				return { type: 'TSArrayType', elementType: one ? first : ANY } as B.TSArrayType;
			}
			case 'NewExpression': {
				if (e.callee.type !== 'Identifier') return ANY;
				const { name } = e.callee;
				if (DICTS.has(name))
					return {
						...named(name),
						typeParameters: e.typeParameters && copyOf(e.typeParameters),
					} as B.TSType;
				if (name === 'RegExp') return named(' RegExp');
				if (name === 'Array') return { type: 'TSArrayType', elementType: ANY } as B.TSArrayType;
				return this.model.classNamed(name) ? named(name) : ANY;
			}
			case 'Identifier': {
				const b = this.model.scope(file).of(e);
				const at = b && this.model.declaration(file, b);
				return at ? this.variable(at.file, at.binding, depth + 1) : ANY;
			}
			case 'MemberExpression': {
				if (e.computed) {
					const list = inner(e.object);
					if (list.type === 'TSStringKeyword') return STRING;
					return list.type === 'TSArrayType' ? list.elementType : ANY;
				}
				const { property } = e;
				if (property.type !== 'Identifier' && property.type !== 'PrivateName') return ANY;
				const key = property.type === 'Identifier' ? property.name : property.id.name;
				if (e.object.type === 'Identifier' && e.object.name === 'Math') return NUMBER;
				const field =
					this.field(file, e.object, key) ?? this.record(this.of(file, e.object, depth + 1), key);
				if (field) return field;
				return key === 'length' || key === 'size' ? NUMBER : ANY;
			}
			case 'CallExpression': {
				const { callee } = e;
				if (callee.type === 'Identifier') {
					if (callee.name === 'String') return STRING;
					if (/^(?:Number|parseInt|parseFloat)$/.test(callee.name)) return NUMBER;
					const b = this.model.scope(file).of(callee);
					const node = b && this.model.declaration(file, b)?.binding.node;
					const f = node?.type === 'VariableDeclarator' ? node.init : node;
					return f && isFunction(f) ? this.returned(f) : ANY;
				}
				if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return ANY;
				if (callee.object.type === 'Identifier' && callee.object.name === 'Math') return NUMBER;
				const own = this.field(file, callee.object, callee.property.name);
				if (own) return own;
				if (TEXTS.has(callee.property.name)) return STRING;
				if (callee.property.name === 'exec') {
					const t = inner(callee.object);
					const name = t.type === 'TSTypeReference' ? (t.typeName as B.Identifier).name : '';
					return name === ' RegExp' ? named(' RegExpMatch') : ANY;
				}
				return COUNTS.has(callee.property.name) ? NUMBER : ANY;
			}
			default:
				return ANY;
		}
	}

	/** The type of a field of a record: an interface, or a type written out. */
	private record(t: B.TSType, key: string): B.TSType | null {
		const own =
			t.type === 'TSTypeReference' && t.typeName.type === 'Identifier'
				? this.model.typeNamed(t.typeName.name)
				: null;
		const members =
			t.type === 'TSTypeLiteral'
				? t.members
				: own?.type === 'TSInterfaceDeclaration'
					? own.body.body
					: [];
		const m = members.find(
			(x): x is B.TSPropertySignature => x.type === 'TSPropertySignature' && keyName(x) === key,
		);
		return m ? this.safe(m.typeAnnotation?.typeAnnotation) : null;
	}

	private returned(f: B.Function): B.TSType {
		return f.returnType?.type === 'TSTypeAnnotation' ? this.safe(f.returnType.typeAnnotation) : ANY;
	}

	/** The type of a member of a class of the project (of what it gives, for a method). */
	private field(file: HandFile, object: B.Node, key: string): B.TSType | null {
		const cls = this.classOf(file, object);
		const m = cls && this.model.memberOf(cls, key);
		if (!m) return cls ? this.parameterField(cls, key) : null;
		if (isFunction(m)) return this.returned(m);
		if (m.type !== 'ClassProperty' && m.type !== 'ClassPrivateProperty') return null;
		if (m.typeAnnotation?.type === 'TSTypeAnnotation')
			return this.safe(m.typeAnnotation.typeAnnotation);
		return m.value ? this.of(file, m.value) : ANY;
	}

	private parameterField(cls: B.Class, key: string): B.TSType | null {
		for (const m of cls.body.body)
			for (const p of m.type === 'ClassMethod' ? m.params : []) {
				if (p.type !== 'TSParameterProperty') continue;
				const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
				if (own.type === 'Identifier' && own.name === key)
					return own.typeAnnotation?.type === 'TSTypeAnnotation'
						? this.safe(own.typeAnnotation.typeAnnotation)
						: ANY;
			}
		return null;
	}

	private classOf(file: HandFile, object: B.Node): B.Class | null {
		return this.model.kinds.classOf(file, object);
	}
}

const named = (name: string): B.TSType =>
	({ type: 'TSTypeReference', typeName: { type: 'Identifier', name } }) as B.TSTypeReference;

export const typeRef = named;
