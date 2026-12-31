// Objects of a class that extends Map, Set or Array (desugar/collections.ts). The class holds the
// collection in a field: `registry.size`, `registry.get(k)`, `stack[0]`, `for (const x of stack)`
// and `[...stack]` are asked of the field, unless the class has a member of that name itself.
import type * as B from '@babel/types';
import type { HeldCollection } from '../desugar';
import type { ClassInfo } from '../class-info';
import type { ExpressionWriter } from '../expressions';
import { bare } from './bare';

const lower = (s: string): string => s.toLowerCase();

type Member = B.MemberExpression | B.OptionalMemberExpression;

/** Annotations of parameters that take a collection. */
const TAKES: Readonly<Record<string, RegExp>> = {
	Map: /^(?:Readonly)?Map$|^WeakMap$/,
	Set: /^(?:Readonly)?Set$|^WeakSet$/,
	Array: /^(?:Readonly)?Array$/,
};

export class HeldCollections {
	private readonly refused = new WeakSet<B.Node>();

	constructor(private readonly x: ExpressionWriter) {}

	/** The class of an object that holds a collection. */
	of(e: B.Node): { cls: ClassInfo; held: HeldCollection } | null {
		const { collections } = this.x.ctx.program;
		if (!collections.size || !this.x.ctx.handwritten) return null;
		const object = bare(e);
		const cls = object.type === 'ThisExpression' ? this.x.ctx.info.cls : this.x.classOf(e);
		const held = cls && collections.get(lower(cls.name));
		return held ? { cls, held } : null;
	}

	/** The collection itself, for a place that walks or copies it. */
	inside<T extends B.Node>(e: T): T | B.MemberExpression {
		const found = this.of(e);
		return found ? this.field(e, found.held) : e;
	}

	/** What `new Map(e)` or a constructor that walks its argument is given: pairs, for a Map. */
	walked(e: B.Expression): B.Expression {
		const from = this.inside(e);
		return this.x.kindOf(from)?.dict === 'map'
			? ({
					type: 'ArrayExpression',
					elements: [{ type: 'SpreadElement', argument: from }],
					loc: e.loc,
				} as unknown as B.ArrayExpression)
			: from;
	}

	/** `stack.length`, `stack[0]`: the member of the collection. */
	member<T extends B.Node>(e: T): T {
		if (e.type !== 'MemberExpression' && e.type !== 'OptionalMemberExpression') return e;
		const m = e as Member;
		if (m.object.type === 'Super') return e;
		const found = this.of(m.object);
		if (!found) return e;
		const name = m.property.type === 'Identifier' && !m.computed ? m.property.name : null;
		if (name !== null && (found.cls.members.has(lower(name)) || name === 'constructor')) return e;
		if (name === null && found.held.kind !== 'Array') return e;
		return { ...e, object: this.field(m.object, found.held) };
	}

	/** `stack.push(1)`, and `total(stack)` where the function takes an array. */
	call<T extends B.Node>(e: T): T {
		if (e.type !== 'CallExpression' || !this.x.ctx.program.collections.size) return e;
		const c = e as unknown as B.CallExpression;
		const callee = this.member(c.callee);
		const args = c.callee.type === 'Identifier' ? this.args(c, c.callee.name) : c.arguments;
		if (callee === c.callee && args === c.arguments) return e;
		return { ...e, callee, arguments: args };
	}

	/** `new Tags(tags)` of a class whose constructor takes a collection. */
	made(e: B.NewExpression, params: readonly B.Node[]): B.NewExpression {
		const args = this.given(e, params, e.callee.type === 'Identifier' ? e.callee.name : 'new');
		return args === e.arguments ? e : { ...e, arguments: args };
	}

	private args(e: B.CallExpression, name: string): B.CallExpression['arguments'] {
		if (this.x.proc.lookup(name)) return e.arguments;
		return this.given(e, this.x.ctx.program.functionDeclaration(name)?.params ?? [], name);
	}

	private given(
		e: B.CallExpression | B.NewExpression,
		params: readonly B.Node[],
		name: string,
	): B.CallExpression['arguments'] {
		let changed = false;
		const args = e.arguments.map((a, i) => {
			const type = typeAt(params, i);
			if (type && isIterable(type) && a.type !== 'SpreadElement') {
				const walked = this.walked(a as B.Expression);
				changed ||= walked !== a;
				return walked;
			}
			const found = this.of(a);
			if (!found) return a;
			if (!type || !takes(type, found.held.kind)) return a;
			changed = true;
			const replaced = [...found.cls.members.values()].filter((m) =>
				MEMBERS[found.held.kind]?.has(m.name),
			);
			if (replaced.length && !this.refused.has(a)) {
				this.refused.add(a);
				this.x.ctx.unsupported(
					a,
					`${name} takes a ${found.held.kind}, and would not see the ${replaced[0]?.name} of ${found.cls.name}: declare the parameter as ${found.cls.name}`,
				);
			}
			return this.field(a, found.held);
		});
		return changed ? args : e.arguments;
	}

	private field(object: B.Node, held: HeldCollection): B.MemberExpression {
		return {
			type: 'MemberExpression',
			object,
			property: { type: 'Identifier', name: held.field },
			computed: false,
			loc: object.loc,
		} as B.MemberExpression;
	}
}

/** Members of the collections that a class may replace. */
const MEMBERS: Readonly<Record<string, ReadonlySet<string>>> = {
	Map: new Set(['get', 'set', 'has', 'delete', 'clear', 'keys', 'values', 'entries', 'forEach']),
	Set: new Set(['add', 'has', 'delete', 'clear', 'keys', 'values', 'entries', 'forEach']),
	Array: new Set([
		...['push', 'pop', 'shift', 'unshift', 'splice', 'at', 'slice', 'concat', 'includes', 'join'],
		...[
			'indexOf',
			'map',
			'filter',
			'reduce',
			'forEach',
			'some',
			'every',
			'find',
			'sort',
			'reverse',
		],
	]),
};

function takes(t: B.TSType, kind: string): boolean {
	if (kind === 'Array' && (t.type === 'TSArrayType' || t.type === 'TSTypeOperator')) return true;
	if (t.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return false;
	return TAKES[kind]?.test(t.typeName.name) ?? false;
}

const isIterable = (t: B.TSType): boolean =>
	t.type === 'TSTypeReference' &&
	t.typeName.type === 'Identifier' &&
	t.typeName.name === 'Iterable';

/** The type of what a call gives at a place: an item of it, where a rest parameter stands. */
function typeAt(params: readonly B.Node[], i: number): B.TSType | null {
	const rest = params.at(-1);
	if (rest?.type !== 'RestElement' || i < params.length - 1) return typeOf(params[i]);
	const list = typeOf(rest);
	if (list?.type === 'TSArrayType') return list.elementType;
	return list?.type === 'TSTypeReference' ? (list.typeParameters?.params[0] ?? null) : null;
}

function typeOf(p: B.Node | undefined): B.TSType | null {
	const own = p?.type === 'TSParameterProperty' ? p.parameter : p;
	const id = own?.type === 'AssignmentPattern' ? own.left : own;
	const t = (id as B.Identifier | undefined)?.typeAnnotation;
	return t?.type === 'TSTypeAnnotation' ? t.typeAnnotation : null;
}
