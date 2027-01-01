// The little type inference the reverse translator needs: the VBA type of a TypeScript
// expression, from literals, the declarations in scope, class members and call results. It
// decides `&` against `+`, `Is` against `=` and `Set` against a plain store, and which substitute
// a member or method stands for (`xs.length` of an array, `m.get(k)` of a Map).
import type * as B from '@babel/types';
import type { Made } from './desugar/rewrite';
import type { ExpressionWriter } from './expressions';
import type { ClassInfo } from './program-info';
import { isConstType, literalType, pairsOf } from './class-info';
import { argumentsOf, dictionaryType } from './object-types';
import { collectionOf, fieldOf, isPlain, itemOf, joinTypes, keyOf, maybe, part } from './shapes';
import { allowsNothing } from './loose-items';
import { bare } from './substitutes/bare';
import { ofValues } from './substitutes/value-of';
import { RegularExpressions } from './substitutes/regexp';
import {
	BIGINT,
	NOT_NUMBER,
	CALLABLE,
	ERROR_VALUE,
	JSON_VALUE,
	VARIANT,
	dictType,
	heldArray,
	listType,
	plainer,
	type VbaType,
} from './types';
import { isString } from './vba-types';

const lower = (s: string): string => s.toLowerCase();
const typeNamed = (name: string, object = false): VbaType => ({ ...VARIANT, name, object });
const STRING = typeNamed('String');
const BOOLEAN = typeNamed('Boolean');
const ARITHMETIC: ReadonlySet<string> = new Set(['-', '*', '/', '%', '**']);
const BITWISE: ReadonlySet<string> = new Set(['&', '|', '^', '<<', '>>', '>>>']);
const COMPARISONS = ['===', '!==', '==', '!=', '<', '<=', '>', '>=', 'instanceof', 'in'];
const NUMBERS = ['Long', 'Double', 'Integer', 'Single', 'Currency', 'Byte'];

/** What a property keeps of the type of its first value: a number may be 2.5 later. */
const widened = (t: VbaType | null): VbaType | null =>
	t && !t.array && !t.list && NUMBERS.includes(t.name) ? typeNamed('Double') : t && part(t);

/** An object of which not even the kind is known. */
const isSomeObject = (t: VbaType): boolean =>
	!(t.dict || t.list || t.array || t.callable || t.promise || t.regex || t.response || t.base);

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

	private isNumber(e: B.Node): boolean {
		const t = this.kindOf(e);
		return !!t && !t.array && !t.list && !t.missing && NUMBERS.includes(t.name);
	}

	/** Whether an expression is an array (a VBA array, or a TypeScript array in a Variant). */
	isArray(e: B.Node): boolean {
		const t = this.kindOf(e);
		return !!t && (t.array || !!t.list);
	}

	/** `Color.Red` of an enum of numbers. */
	private isEnumMember(e: B.MemberExpression): boolean {
		const { object: o } = e;
		if (!this.ctx.handwritten || e.computed || o.type !== 'Identifier') return false;
		const { enums } = this.ctx.program;
		return (enums.get(o.name.toLowerCase())?.length ?? 0) > 0 && !this.proc.lookup(o.name);
	}

	/** The types read for the question asked now: `a.b().c()` asks about `a.b()` many times. */
	private read: Map<B.Node, VbaType | null> | null = null;

	/** The VBA type of an expression, when the declarations tell it; null when unknown. */
	kindOf(e: B.Node): VbaType | null {
		if (!this.read) {
			this.read = new Map();
			try {
				return this.typeOf(e);
			} finally {
				this.read = null;
			}
		}
		const known = this.read.get(e);
		if (known !== undefined) return known;
		const t = this.typeOf(e);
		this.read?.set(e, t);
		return t;
	}

	private typeOf(e: B.Node): VbaType | null {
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
				return this.ctx.handwritten
					? literalType(e, (p) => widened(this.kindOf(p)))
					: dictType('record');
			case 'ArrayExpression':
				return this.ctx.handwritten
					? listType(pairsOf(e, (i) => widened(this.kindOf(i))) ?? this.common(e.elements))
					: null;
			case 'ArrowFunctionExpression':
			case 'FunctionExpression':
				return { ...CALLABLE, returns: () => this.ctx.program.statics.result(e as B.Function) };
			case 'NewExpression': {
				const name = e.callee.type === 'Identifier' ? e.callee.name : 'Object';
				if (/^(?:Weak)?(?:Map|Set)$/.test(name)) return this.collection(e, name);
				if (name === 'Array') return listType();
				if (this.x.sub.support.isNewError(e)) return ERROR_VALUE;
				const date = this.x.sub.dates.type(e);
				if (date) return date;
				if (name === 'RegExp' && this.ctx.handwritten) return RegularExpressions.typeOf(e);
				const args = argumentsOf(e);
				return { ...typeNamed(name, true), ...(args.length && { args }) };
			}
			case 'Identifier': {
				if (e.name === 'Nothing') return typeNamed('Object', true);
				if (e.name === 'undefined') return null;
				if (this.x.sub.bits.inEnum) return typeNamed('Long');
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
				return this.isEnumMember(e) ? typeNamed('Long') : this.member(e);
			case 'OptionalMemberExpression':
				return this.chained(this.member(e));
			case 'OptionalCallExpression':
				e = this.x.sub.inside.call(e);
				return this.chained(this.x.calls.resultType(e as unknown as B.CallExpression));
			case 'CallExpression':
				if (this.x.sub.own.isOpen(e)) return null;
				e = this.x.sub.inside.call(e);
				return this.x.sub.resultType(e) ?? this.x.calls.resultType(e as B.CallExpression);
			case 'UnaryExpression':
				e = ofValues(this.x, e);
				if (e.operator === 'typeof') return STRING;
				if (e.operator === '!' || e.operator === 'delete') return BOOLEAN;
				if (e.operator === '-' || e.operator === '+') {
					const moment = this.x.sub.dates.type(e);
					if (moment) return moment;
					const t = this.kindOf(e.argument);
					// `+text` is a number.
					return this.ctx.handwritten && (e.operator === '+' || t?.name === 'String')
						? typeNamed('Double')
						: t;
				}
				if (e.operator === '~') {
					if (this.kindOf(e.argument)?.big) return BIGINT;
					return this.ctx.handwritten && this.isNumber(e.argument) ? typeNamed('Double') : null;
				}
				return null;
			case 'BinaryExpression': {
				e = ofValues(this.x, e);
				const moments = this.x.sub.dates.type(e);
				if (moments) return moments;
				if (e.operator === '+')
					return this.isString(e.left) || this.isString(e.right)
						? STRING
						: this.x.sub.bigints.gives(e)
							? BIGINT
							: this.isNumber(e.left) && this.isNumber(e.right)
								? this.kindOf(e.left)?.nan || this.kindOf(e.right)?.nan
									? NOT_NUMBER
									: typeNamed('Double')
								: null;
				if (this.x.sub.bigints.gives(e)) return BIGINT;
				if (COMPARISONS.includes(e.operator)) return BOOLEAN;
				if (this.ctx.handwritten && BITWISE.has(e.operator))
					return this.isNumber(e.left) && this.isNumber(e.right) ? typeNamed('Double') : null;
				// (With a number on one side it cannot be a BigInt.)
				if (!ARITHMETIC.has(e.operator)) return null;
				if (this.kindOf(e.left)?.nan || this.kindOf(e.right)?.nan) return NOT_NUMBER;
				return this.isNumber(e.left) || this.isNumber(e.right) ? typeNamed('Double') : null;
			}
			case 'AssignmentExpression':
				return (e.operator === '=' ? this.kindOf(e.right) : null) ?? this.kindOf(e.left);
			case 'UpdateExpression':
				return this.kindOf(e.argument);
			case 'LogicalExpression':
				return this.present(
					e.operator === '??' ? this.coalesced(e) : this.same(e.left, e.right),
					e.operator === '&&' ? null : e.right,
				);
			case 'ConditionalExpression':
				return this.same(e.consequent, e.alternate);
			case 'AwaitExpression':
				return this.kindOf(e.argument);
			case 'TSAsExpression':
			case 'TSTypeAssertion':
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

	/** `new Map<string, Inner>()`, `new Map([['a', inner]])`, `new Set(list)`. */
	private collection(e: B.NewExpression, name: string): VbaType {
		const said = dictionaryType(name, argumentsOf(e), (t) => this.ctx.program.typeOf(t));
		if (said?.shape) return said;
		const [from] = e.arguments;
		const dict = name.endsWith('Map') ? 'map' : 'set';
		const given = from && this.ctx.handwritten ? this.kindOf(from) : null;
		if (given?.dict === dict) return given;
		return collectionOf(dict, given ? part(given.list) : null);
	}

	/** Whether nothing tells what a value is: a Dictionary, an object of a class or anything else. */
	isUnknown(at: B.Node): boolean {
		const e = bare(at);
		if (!this.ctx.handwritten || /^(?:ThisExpression|Super|NullLiteral)$/.test(e.type))
			return false;
		if (e.type === 'Identifier' && !this.isValue(e)) return false;
		if (this.isForeign(e)) return false;
		const t = this.kindOf(e);
		if (!t) return true;
		return t.name === 'Object' ? isSomeObject(t) : isPlain(t);
	}

	/** Whether a value comes from the host (`host.ActiveSheet.Range(...)`): its objects are not the program's. */
	isForeign(at: B.Node): boolean {
		const e = bare(at);
		if (e.type === 'MemberExpression' || e.type === 'OptionalMemberExpression')
			return this.isForeign(e.object);
		if (e.type === 'CallExpression' || e.type === 'OptionalCallExpression')
			return this.isForeign(e.callee);
		if (e.type !== 'Identifier') return false;
		const known = this.proc.lookup(e.name)?.type ?? this.x.sub.lambdas.capturedType(e);
		return known ? !!known.foreign : this.ctx.hosts.has(e.name);
	}

	/** Whether a name is a variable, not a module, a class or something of the library. */
	private isValue(e: B.Identifier): boolean {
		if (this.proc.lookup(e.name) || this.x.sub.lambdas.capturedType(e)) return true;
		const from = this.ctx.imported.get(e.name);
		const home = from && this.ctx.program.modules.get(lower(from.module));
		return !!from && !!home?.variables.has(lower(from.name));
	}

	/** `e as NotFound`: the class the program says, for a value VBA knows nothing of. */
	private cast(e: B.TSAsExpression | B.TSTypeAssertion): VbaType | null {
		const own = this.kindOf(e.expression);
		if (!this.ctx.handwritten || own?.json) return own;
		// `null as string | null`: what the variable may hold later.
		const whole = this.ctx.program.typeOf(e.typeAnnotation);
		if (whole && (e.expression.type === 'NullLiteral' || whole.nul || whole.mixed)) return whole;
		if (own?.dict || own?.list || own?.array) {
			// `{} as Config`, `[] as Item[]`: the same kind of value, of which the type says more.
			if (isConstType(e.typeAnnotation)) return own;
			const said = this.ctx.program.typeOf(e.typeAnnotation);
			const held = said && heldArray(said);
			return held && (held.dict ? held.dict === own.dict : held.list && own.list) ? held : own;
		}
		if (own && own.name !== 'Variant' && own.name !== 'Object' && !own.object) return own;
		const said = this.ctx.program.typeOf(e.typeAnnotation);
		if (said?.name === 'Date' || said?.callable) return said;
		if (!said?.object || !this.ctx.program.classes.has(lower(said.base ?? said.name))) return own;
		// `parts.get(key) as Part | undefined`
		return own?.missing || own?.undef || allowsNothing(e.typeAnnotation)
			? { ...said, missing: true }
			: said;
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
			if (object?.list) {
				const item = itemOf(object, e.property);
				return (e as Made).loose && item ? { ...item, missing: true } : item;
			}
			if (object?.dict === 'record') return this.field(object, keyOf(e.property));
			if ((object?.name === 'String' || object?.plain) && !object.array)
				return (e as Made).loose || (e as Made).asked ? { ...STRING, missing: true } : STRING;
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
		if (object?.dict === 'record' && this.ctx.handwritten) {
			const constant = this.x.sub.constantType(e);
			return constant ?? this.field(object, prop);
		}
		if (object?.callable && this.ctx.handwritten) return this.field(object, prop);
		const constant =
			this.x.sub.constantType(e) ??
			this.x.sub.support.memberType(e) ??
			this.x.sub.library.memberType(e) ??
			this.x.sub.responses.type(e);
		if (constant) return constant;
		if (object && !object.object && !object.array) {
			const field = this.ctx.program.fieldType(object.name, prop);
			if (field) return field;
		}
		const owner = e.object.type === 'ThisExpression' ? this.ctx.info.cls : this.classOf(e.object);
		return owner?.members.get(lower(prop))?.type ?? null;
	}

	/** What a field of an object holds; one that may be left out is Empty then. */
	private field(object: VbaType, name: string | null): VbaType | null {
		return fieldOf(object, name)?.type ?? null;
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
	private chained(t: VbaType | null): VbaType | null {
		if (this.ctx.handwritten && (t?.dict || (t?.object && !t.array && !t.list))) return maybe(t);
		if (!t || !this.ctx.handwritten || t.object || t.array || t.list || t.name === 'Variant')
			return t;
		return { ...t, missing: true };
	}

	/** What `a ?? b` holds: `found ?? 'none'` is an object or a text. */
	private coalesced(e: B.LogicalExpression): VbaType | null {
		const t = this.kindOf(e.left);
		if (!this.ctx.handwritten || !t) return t;
		if (this.kindOf(e.right)) return this.same(e.left, e.right);
		// (`c.error ?? c.value`: a text or whatever the value is.)
		const none =
			e.right.type === 'NullLiteral' ||
			(e.right.type === 'Identifier' && e.right.name === 'undefined');
		return none || t.object || t.list || t.array ? t : null;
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
		if (!ta || !tb) {
			const [t, other] = ta ? [ta, b] : [tb, a];
			if (!t?.object || t.list) return null;
			if (other.type === 'NullLiteral') return t;
			// `found ? item : undefined`
			const none = other.type === 'Identifier' && other.name === 'undefined';
			return none && this.ctx.handwritten ? maybe(t) : null;
		}
		if (ta.name === tb.name && !!ta.list === !!tb.list && ta.array === tb.array)
			return tb.missing ? tb : plainer(ta, tb);
		if (NUMBERS.includes(ta.name) && NUMBERS.includes(tb.name)) return typeNamed('Double');
		return null;
	}

	/** The type every item of an array literal has, or Variant. */
	private common(items: readonly (B.Node | null)[]): VbaType {
		let t: VbaType | null = null;
		let loose = false;
		for (const i of items) {
			if (!i) return VARIANT;
			const k = i.type === 'SpreadElement' ? this.spread(i.argument) : this.kindOf(i);
			loose ||= !!k?.object && !!(k.missing || k.undef);
			// Two Variants are of one kind only when both are BigInts.
			if (k?.name === 'Variant' && !k.big && !k.list && items.length > 1) return VARIANT;
			if (t && !!t.big !== !!k?.big) return VARIANT;
			if (!k || (t && k.name !== t.name && !this.numbers(k, t))) return VARIANT;
			t = t && (t.dict || k.dict || t.list || k.list) ? (joinTypes(t, k) ?? VARIANT) : k;
		}
		// `[1, 2]` may get 2.5 later.
		return t && NUMBERS.includes(t.name)
			? typeNamed('Double')
			: ((loose ? maybe(t) : t) ?? VARIANT);
	}

	/** What `...list` and `...text` add to an array literal. */
	private spread(e: B.Expression): VbaType | null {
		const t = this.kindOf(e);
		return t?.list ?? (isString(t) && !t?.array ? STRING : null);
	}

	private numbers(a: VbaType, b: VbaType): boolean {
		return NUMBERS.includes(a.name) && NUMBERS.includes(b.name);
	}

	/** The class of an object expression, when its type names one of the program. */
	classOf(e: B.Node): ClassInfo | null {
		return this.ctx.program.classOf(this.kindOf(e));
	}
}
