// The little type inference the reverse translator needs: the VBA type of a TypeScript
// expression, from literals, the declarations in scope, class members and call results. It
// decides `&` against `+`, `Is` against `=` and `Set` against a plain store, and which substitute
// a member or method stands for (`xs.length` of an array, `m.get(k)` of a Map).
import type * as B from '@babel/types';
import type { Made } from './desugar/rewrite';
import type { ExpressionWriter } from './expressions';
import type { ClassInfo } from './program-info';
import { RegularExpressions } from './substitutes/regexp';
import {
	BIGINT,
	CALLABLE,
	ERROR_VALUE,
	JSON_VALUE,
	VARIANT,
	dictType,
	listType,
	type VbaType,
} from './types';

const lower = (s: string): string => s.toLowerCase();
const typeNamed = (name: string, object = false): VbaType => ({ ...VARIANT, name, object });
const STRING = typeNamed('String');
const BOOLEAN = typeNamed('Boolean');
const COMPARISONS = ['===', '!==', '==', '!=', '<', '<=', '>', '>=', 'instanceof', 'in'];
const NUMBERS = ['Long', 'Double', 'Integer', 'Single', 'Currency', 'Byte'];

export class TypeInference {
	constructor(private readonly x: ExpressionWriter) {}

	private get proc() {
		return this.x.proc;
	}

	private get ctx() {
		return this.x.ctx;
	}

	/** Whether an expression is a string, as far as the types tell. */
	isString(e: B.Node): boolean {
		const t = this.kindOf(e);
		return !!t && !t.array && !t.list && t.name === 'String';
	}

	/** Whether an expression is an object reference (so `=` is `Is` and a store is `Set`). */
	isObject(e: B.Node): boolean {
		const t = this.kindOf(e);
		return !!t && !t.array && !t.list && t.object;
	}

	/** Whether an expression is an array (a VBA array, or a TypeScript array in a Variant). */
	isArray(e: B.Node): boolean {
		const t = this.kindOf(e);
		return !!t && (t.array || !!t.list);
	}

	/** The VBA type of an expression, when the declarations tell it; null when unknown. */
	kindOf(e: B.Node): VbaType | null {
		switch (e.type) {
			case 'StringLiteral':
			case 'TemplateLiteral':
				return STRING;
			case 'NumericLiteral':
				return typeNamed(Number.isInteger(e.value) ? 'Long' : 'Double');
			case 'BooleanLiteral':
				return BOOLEAN;
			case 'BigIntLiteral':
				return BIGINT;
			case 'RegExpLiteral':
				return RegularExpressions.typeOf(e);
			case 'NullLiteral':
			case 'ThisExpression':
				return typeNamed('Object', true);
			case 'ObjectExpression':
				return dictType('record');
			case 'ArrayExpression':
				return this.ctx.handwritten ? listType(this.common(e.elements)) : null;
			case 'ArrowFunctionExpression':
			case 'FunctionExpression':
				return CALLABLE;
			case 'NewExpression': {
				const name = e.callee.type === 'Identifier' ? e.callee.name : 'Object';
				if (name === 'Map' || name === 'WeakMap') return dictType('map');
				if (name === 'Set' || name === 'WeakSet') return dictType('set');
				if (name === 'Array') return listType();
				if (this.x.sub.support.isNewError(e)) return ERROR_VALUE;
				const date = this.x.sub.dates.type(e);
				if (date) return date;
				if (name === 'RegExp' && this.ctx.handwritten) return RegularExpressions.typeOf(e);
				return typeNamed(name, true);
			}
			case 'Identifier': {
				if (e.name === 'Nothing') return typeNamed('Object', true);
				if (e.name === 'undefined') return null;
				const v = this.proc.lookup(e.name);
				if (v) return v.type;
				const captured = this.x.sub.lambdas.capturedType(e);
				if (captured) return captured;
				const subject = this.proc.subjects.get(e.name);
				if (subject) return subject;
				const from = this.ctx.imported.get(e.name);
				const variables = from && this.ctx.program.modules.get(lower(from.module))?.variables;
				const type = from && variables?.get(lower(from.name));
				if (type) return type;
				if (this.x.sub.lambdas.isFunctionName(e.name)) return CALLABLE;
				return null;
			}
			case 'MemberExpression':
				return this.member(e);
			case 'OptionalMemberExpression':
				return this.maybe(this.member(e));
			case 'OptionalCallExpression':
				e = this.x.sub.inside.call(e);
				return this.maybe(this.x.calls.resultType(e as unknown as B.CallExpression));
			case 'CallExpression':
				e = this.x.sub.inside.call(e);
				return this.x.sub.resultType(e) ?? this.x.calls.resultType(e as B.CallExpression);
			case 'UnaryExpression':
				if (e.operator === 'typeof') return STRING;
				if (e.operator === '!' || e.operator === 'delete') return BOOLEAN;
				if (e.operator === '-' || e.operator === '+') return this.kindOf(e.argument);
				if (e.operator === '~') return this.kindOf(e.argument)?.big ? BIGINT : null;
				return null;
			case 'BinaryExpression':
				if (e.operator === '+')
					return this.isString(e.left) || this.isString(e.right)
						? STRING
						: this.x.sub.bigints.gives(e)
							? BIGINT
							: null;
				if (this.x.sub.bigints.gives(e)) return BIGINT;
				if (COMPARISONS.includes(e.operator)) return BOOLEAN;
				return null;
			case 'AssignmentExpression':
				return (e.operator === '=' ? this.kindOf(e.right) : null) ?? this.kindOf(e.left);
			case 'UpdateExpression':
				return this.kindOf(e.argument);
			case 'LogicalExpression':
				return this.present(
					e.operator === '??' ? this.kindOf(e.left) : this.same(e.left, e.right),
					e.operator === '&&' ? null : e.right,
				);
			case 'ConditionalExpression':
				return this.same(e.consequent, e.alternate);
			case 'AwaitExpression':
				return this.kindOf(e.argument);
			case 'TSAsExpression':
				return this.cast(e);
			case 'TSNonNullExpression': {
				const t = this.kindOf(e.expression);
				return t?.missing ? { ...t, missing: false } : t;
			}
			case 'TSSatisfiesExpression':
			case 'ParenthesizedExpression':
				return this.kindOf(e.expression);
			default:
				return null;
		}
	}

	/** `e as NotFound`: the class the program says, for a value VBA knows nothing of. */
	private cast(e: B.TSAsExpression): VbaType | null {
		const own = this.kindOf(e.expression);
		if (!this.ctx.handwritten || own?.dict || own?.list || own?.array) return own;
		if (own && own.name !== 'Variant' && own.name !== 'Object' && !own.object) return own;
		const said = this.ctx.program.typeOf(e.typeAnnotation);
		return said?.object && this.ctx.program.classes.has(lower(said.base ?? said.name)) ? said : own;
	}

	/** `box['size']` as `box.size`, when the key is a member of the object's class. */
	named<T extends B.Node>(e: T): T {
		const { named } = e as Made;
		if (named === undefined) return this.x.sub.inside.member(e);
		const { object } = e as unknown as B.MemberExpression;
		const cls = object.type === 'ThisExpression' ? this.ctx.info.cls : this.classOf(object);
		if (!cls?.members.has(lower(named))) return e;
		return {
			...e,
			computed: false,
			property: { type: 'Identifier', name: named },
			named: undefined,
		};
	}

	private member(at: B.MemberExpression | B.OptionalMemberExpression): VbaType | null {
		const e = this.named(at);
		const object = this.kindOf(e.object);
		if (object?.match && (object.match.place || e.computed)) return this.x.sub.regexps.partType(e);
		if (this.x.sub.regexps.regexOf(e)) return this.x.sub.regexps.propertyType(e);
		if (object?.json)
			return !e.computed && e.property.type === 'Identifier' && e.property.name === 'length'
				? typeNamed('Long')
				: JSON_VALUE;
		if (e.computed) {
			if (object?.list) return object.list.name === 'Variant' ? null : object.list;
			if (object?.name === 'String' && !object.array) return STRING;
			return object?.array
				? object.rank > 1
					? { ...object, rank: object.rank - 1 }
					: { ...object, array: false, rank: 0 }
				: null;
		}
		const prop = e.property.type === 'Identifier' ? e.property.name : '';
		if (e.object.type === 'Identifier' && !this.proc.lookup(e.object.name)) {
			const owner = this.ctx.namespaces.get(e.object.name);
			if (owner)
				return this.ctx.program.modules.get(lower(owner))?.variables.get(lower(prop)) ?? null;
		}
		if (prop === 'length' && (object?.array || object?.list || object?.name === 'String'))
			return typeNamed('Long');
		if (prop === 'size' && object?.dict) return typeNamed('Long');
		if (e.object.type === 'Identifier' && prop === 'value') {
			const v = this.proc.lookup(e.object.name);
			if (v?.ref) return v.type;
			const record = this.proc.subjects.get(e.object.name + '.value');
			if (record) return record;
		}
		const constant =
			this.x.sub.constantType(e) ??
			this.x.sub.support.memberType(e) ??
			this.x.sub.responses.type(e);
		if (constant) return constant;
		if (object && !object.object && !object.array) {
			const field = this.ctx.program.fieldType(object.name, prop);
			if (field) return field;
		}
		const owner = e.object.type === 'ThisExpression' ? this.ctx.info.cls : this.classOf(e.object);
		return owner?.members.get(lower(prop))?.type ?? null;
	}

	/** The type of the variable, element or field that `refTo`, `refItem` or `refProp` refers to. */
	placeOf(e: B.Node): VbaType | null {
		if (e.type !== 'CallExpression') return null;
		const [first, second] = e.arguments;
		if (!first) return null;
		switch (this.x.calls.helperName(e.callee)) {
			case 'refTo':
				return first.type === 'ArrowFunctionExpression' ? this.kindOf(first.body) : null;
			case 'refItem':
			case 'keptItem':
			case 'refMidItem': {
				const array = this.kindOf(first);
				return array?.array && array.rank === e.arguments.length - 1
					? { ...array, array: false, rank: 0 }
					: null;
			}
			case 'refProp': {
				const owner = this.kindOf(first);
				return owner && second?.type === 'StringLiteral'
					? (this.ctx.program.fieldType(owner.name, second.value) ?? null)
					: null;
			}
			default:
				return null;
		}
	}

	/** How the property a member access stores into is written, when its class is known. */
	setterOf(at: B.Node): 'let' | 'set' | undefined {
		const e = this.named(at);
		if (e.type !== 'MemberExpression' || e.computed || e.property.type !== 'Identifier')
			return undefined;
		// `d.value` of a cell is the variable itself, not a member of the object that it holds.
		if (e.property.name === 'value' && this.isCell(e.object)) return undefined;
		const owner = e.object.type === 'ThisExpression' ? this.ctx.info.cls : this.classOf(e.object);
		return owner?.members.get(lower(e.property.name))?.setter;
	}

	private isCell(e: B.Node): boolean {
		return (
			(e.type === 'Identifier' && this.proc.lookup(e.name)?.ref) || this.kindOf(e)?.ref === true
		);
	}

	/** What an optional chain gives: undefined when a value before `?.` is missing. */
	private maybe(t: VbaType | null): VbaType | null {
		if (!t || !this.ctx.handwritten || t.object || t.array || t.list || t.name === 'Variant')
			return t;
		return { ...t, missing: true };
	}

	/** The type of `a ?? b`: it can be undefined only when `b` can. */
	private present(t: VbaType | null, otherwise: B.Node | null): VbaType | null {
		if (!t?.missing || !otherwise) return t;
		const other = this.kindOf(otherwise);
		return other?.name === t.name && !other.missing ? { ...t, missing: false } : t;
	}

	/** The type two branches share, if they share one. */
	private same(a: B.Node, b: B.Node): VbaType | null {
		const ta = this.kindOf(a);
		const tb = this.kindOf(b);
		if (!ta || !tb) return ta?.object && b.type === 'NullLiteral' ? ta : null;
		if (ta.name === tb.name && !!ta.list === !!tb.list && ta.array === tb.array)
			return tb.missing ? tb : ta;
		if (NUMBERS.includes(ta.name) && NUMBERS.includes(tb.name)) return typeNamed('Double');
		return null;
	}

	/** The type every item of an array literal has, or Variant. */
	private common(items: readonly (B.Node | null)[]): VbaType {
		let t: VbaType | null = null;
		for (const i of items) {
			if (!i) return VARIANT;
			const k =
				i.type === 'SpreadElement' ? (this.kindOf(i.argument)?.list ?? null) : this.kindOf(i);
			// Two Variants are of one kind only when both are BigInts.
			if (k?.name === 'Variant' && !k.big && items.length > 1) return VARIANT;
			if (t && !!t.big !== !!k?.big) return VARIANT;
			if (!k || (t && k.name !== t.name && !this.numbers(k, t))) return VARIANT;
			t = k;
		}
		// `[1, 2]` may get 2.5 later.
		return t && NUMBERS.includes(t.name) ? typeNamed('Double') : (t ?? VARIANT);
	}

	private numbers(a: VbaType, b: VbaType): boolean {
		return NUMBERS.includes(a.name) && NUMBERS.includes(b.name);
	}

	/** The class of an object expression, when its type names one of the program. */
	classOf(e: B.Node): ClassInfo | null {
		const t = this.kindOf(e);
		return t?.object || t?.base
			? (this.ctx.program.classes.get(lower(t.base ?? t.name)) ?? null)
			: null;
	}
}
