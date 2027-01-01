// Which expressions are typed arrays (`Uint8Array`) or lists of them: by the type a name is declared
// with, or by what it is given first. For the pass that writes them as plain lists (typed-arrays.ts).
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { NameIndex, nameOf } from './name-index';
import { find, isFunction } from './rewrite';

/** `of` is the name without `Array`; `depth` counts the lists around it (0: the typed array itself). */
export interface TypedKind {
	readonly of: string;
	readonly depth: number;
}

const NAME = /^((?:Int|Uint)(?:8|16|32)|Uint8Clamped|Float(?:16|32|64))Array$/;
/** The size of one number of a kind. */
export const bitsOf = (kind: string): number => Number(/\d+/.exec(kind)?.[0]);

/** Methods that give an array of the same kind. */
const SAME = /^(?:slice|subarray|map|filter|fill|sort|reverse|toSorted|toReversed|with|concat)$/;
const ITEM = /^(?:at|find|findLast|pop|shift)$/;
/** Methods whose callback gets each item first. */
const WALKS = /^(?:map|filter|find|findLast|findIndex|some|every|forEach|flatMap)$/;

export class TypedKinds extends NameIndex {
	/** The types and values of each field name. */
	private readonly fields = new Map<string, B.Node[]>();
	private readonly aliases = new Map<string, B.TSType>();
	private readonly own = new Set<string>();
	private readonly walked = new Map<B.Node, B.Node>();
	private readonly asked = new Set<B.Node>();
	/** The changes of each file, made once all of them have been read. */
	readonly changes: (() => void)[] = [];

	constructor(project: Project) {
		super(project);
		for (const { program } of project.files)
			for (const n of find(program, (_): _ is B.Node => true)) this.note(n);
	}

	private note(n: B.Node): void {
		const field = (key: B.Node, ...from: (B.Node | null | undefined)[]): void => {
			const name = fieldName(key);
			if (name !== null)
				this.fields.set(name, [
					...(this.fields.get(name) ?? []),
					...from.filter((f): f is B.Node => !!f),
				]);
		};
		if (n.type === 'ClassProperty' || n.type === 'ClassPrivateProperty')
			field(n.key, n.typeAnnotation ?? n.value);
		else if (n.type === 'TSPropertySignature') field(n.key, n.typeAnnotation);
		else if (n.type === 'ObjectProperty' && !n.computed) field(n.key, n.value);
		else if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression') {
			if (!n.left.computed && n.operator === '=') field(n.left.property, n.right);
		} else if (n.type === 'TSParameterProperty') {
			const p = n.parameter.type === 'AssignmentPattern' ? n.parameter.left : n.parameter;
			if (p.type === 'Identifier') field(p, p.typeAnnotation);
		} else if (n.type === 'TSTypeAliasDeclaration') this.aliases.set(n.id.name, n.typeAnnotation);
		else if (/^(?:Class|TSInterface)Declaration$/.test(n.type)) {
			const { id } = n as B.ClassDeclaration;
			if (id) this.own.add(id.name);
		} else if (n.type === 'CallExpression') {
			const c = n.callee.type === 'MemberExpression' ? n.callee : null;
			const [f] = n.arguments;
			if (c && f && isFunction(f) && f.params[0] && WALKS.test(nameOf(c.property) ?? ''))
				this.walked.set(f.params[0], c.object);
		}
	}

	/** `Uint8` of the library's `Uint8Array`, where `e` names it. */
	named(e: B.Node): string | null {
		if (e.type !== 'Identifier' || !this.isGlobal(e, e.name)) return null;
		return NAME.exec(e.name)?.[1] ?? null;
	}

	/** The kind of a value that is a typed array itself. */
	kindOf(e: B.Node): string | null {
		const k = this.of(e);
		return k?.depth === 0 ? k.of : null;
	}

	/** Whether a number is for certain one that the array can hold. */
	fits(e: B.Node, kind: string): boolean {
		if (kind === 'Float64') return true;
		const at = plain(e);
		const isFloat = kind.startsWith('Float');
		const signed = kind.startsWith('Int');
		const bits = bitsOf(kind);
		const top = 2 ** (signed ? bits - 1 : bits) - 1;
		switch (at.type) {
			case 'NumericLiteral':
				return isFloat
					? Math.fround(at.value) === at.value && bits === 32
					: Number.isInteger(at.value) && at.value <= top;
			case 'UnaryExpression':
				if (at.operator === '-' && at.argument.type === 'NumericLiteral')
					return signed && Number.isInteger(at.argument.value) && at.argument.value <= top + 1;
				return at.operator === '~' && kind === 'Int32';
			case 'ConditionalExpression':
				return this.fits(at.consequent, kind) && this.fits(at.alternate, kind);
			case 'MemberExpression':
				return at.computed && this.kindOf(at.object) === kind;
			case 'BinaryExpression': {
				if (isFloat) return false;
				if (at.operator === '>>>') return kind === 'Uint32';
				if (/^(?:[|^&]|<<|>>)$/.test(at.operator) && kind === 'Int32') return true;
				return (
					at.operator === '&' &&
					[at.left, at.right].some(
						(x) => x.type === 'NumericLiteral' && x.value <= Math.min(top, 2 ** 31 - 1),
					)
				);
			}
			default:
				return false;
		}
	}

	private of(node: B.Node): TypedKind | null {
		const e = plain(node);
		if (this.asked.has(e)) return null;
		this.asked.add(e);
		try {
			return this.find(e);
		} finally {
			this.asked.delete(e);
		}
	}

	private find(e: B.Node): TypedKind | null {
		switch (e.type) {
			case 'NewExpression': {
				const of = this.named(e.callee);
				return of === null ? null : { of, depth: 0 };
			}
			case 'CallExpression':
				return this.ofCall(e);
			case 'Identifier':
				return this.ofName(e);
			case 'MemberExpression':
				return e.computed && e.property.type !== 'StringLiteral'
					? inner(this.of(e.object))
					: this.ofField(fieldName(e.property));
			case 'ArrayExpression': {
				const first = e.elements[0];
				return first && first.type !== 'SpreadElement' ? outer(this.of(first)) : null;
			}
			case 'ConditionalExpression':
				return this.of(e.consequent) ?? this.of(e.alternate);
			case 'LogicalExpression':
				return this.of(e.left) ?? this.of(e.right);
			case 'AssignmentExpression':
				return this.of(e.right);
			default:
				return null;
		}
	}

	private ofCall(e: B.CallExpression): TypedKind | null {
		const c = plain(e.callee);
		if (c.type === 'MemberExpression' && !c.computed) {
			const name = nameOf(c.property) ?? '';
			const of = this.named(c.object);
			if (of !== null) return /^(?:from|of)$/.test(name) ? { of, depth: 0 } : null;
			const [first, second] = e.arguments;
			if (name === 'from' && this.isGlobal(c.object, 'Array')) return outer(this.made(second));
			if (c.object.type !== 'Super') {
				const on = this.of(c.object);
				if (on && ITEM.test(name)) return inner(on);
				if (name === 'map' && on?.depth !== 0) return outer(this.made(first));
				if (on && SAME.test(name)) return on;
			}
		}
		const f = this.target(e);
		if (!f) return null;
		if (f.returnType) return this.ofType(f.returnType);
		return first(this.results(f), (r) => this.of(r));
	}

	/** What the function that makes each item gives. */
	private made(f: B.Node | undefined): TypedKind | null {
		return f && isFunction(f) ? first(this.results(f), (r) => this.of(r)) : null;
	}

	private ofName(e: B.Identifier): TypedKind | null {
		const b = this.binding(e);
		if (!b) return null;
		const { node } = b;
		const declared = (p: B.Node): TypedKind | null =>
			p.type === 'Identifier' ? this.ofType(p.typeAnnotation) : null;
		if (node.type !== 'VariableDeclarator') {
			const p = node.type === 'AssignmentPattern' ? node.left : node;
			const walked = this.walked.get(node);
			return declared(p) ?? (walked ? inner(this.of(walked)) : null);
		}
		if (node.id.type !== 'Identifier') return null;
		const loop = this.loops.get(node);
		return (
			declared(node.id) ?? (loop ? inner(this.of(loop)) : node.init ? this.of(node.init) : null)
		);
	}

	private ofField(name: string | null): TypedKind | null {
		return first((name !== null && this.fields.get(name)) || [], (f) =>
			f.type === 'TSTypeAnnotation' ? this.ofType(f) : this.of(f),
		);
	}

	private ofType(t: B.Node | null | undefined): TypedKind | null {
		switch (t?.type) {
			case 'TSTypeAnnotation':
			case 'TSParenthesizedType':
			case 'TSTypeOperator':
				return this.ofType(t.typeAnnotation);
			case 'TSArrayType':
				return outer(this.ofType(t.elementType));
			case 'TSUnionType':
				return first(t.types, (u) => this.ofType(u));
			case 'TSTypeReference': {
				if (t.typeName.type !== 'Identifier') return null;
				const { name } = t.typeName;
				const [of] = t.typeParameters?.params ?? [];
				if (/^(?:Readonly)?Array$/.test(name)) return outer(this.ofType(of));
				if (name === 'Readonly') return this.ofType(of);
				const alias = this.aliases.get(name);
				if (alias && !this.asked.has(alias)) {
					this.asked.add(alias);
					const found = this.ofType(alias);
					this.asked.delete(alias);
					return found;
				}
				const typed = this.own.has(name) ? null : NAME.exec(name)?.[1];
				return typed ? { of: typed, depth: 0 } : null;
			}
			default:
				return null;
		}
	}
}

const fieldName = (key: B.Node): string | null =>
	key.type === 'PrivateName' ? `#${key.id.name}` : nameOf(key);

const outer = (k: TypedKind | null): TypedKind | null => k && { of: k.of, depth: k.depth + 1 };

const inner = (k: TypedKind | null): TypedKind | null =>
	k && k.depth > 0 ? { of: k.of, depth: k.depth - 1 } : null;

function first<T>(all: readonly T[], f: (x: T) => TypedKind | null): TypedKind | null {
	for (const x of all) {
		const found = f(x);
		if (found) return found;
	}
	return null;
}
