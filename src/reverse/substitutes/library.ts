// TypeScript's standard library as VBA's: string methods (strings.ts), array methods
// (arrays.ts), `Math` (`Math.floor` is `Int`, `Math.round` is `TsSupport.JsRound` and
// `Math.max` is `TsSupport.MaxOf`) and numbers (`parseInt`, `toFixed`) in numbers.ts, the
// conversions to text (`String(x)`, a template literal's values) and `console.log`, which is
// `Debug.Print` with the values as TypeScript would print them (`true`, not `True`).
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { consoleCall } from './console';
import { atom, binaryOut, PREC, wrap, type Out } from '../syntax';
import {
	BIGINT,
	JSON_VALUE,
	dictType,
	isString,
	listType,
	typeNamed,
	type VbaType,
} from '../types';
import { ARRAY_ONLY, ArrayMethods } from './arrays';
import { jsonCall } from './json';
import { isNumber, NumberFunctions } from './numbers';
import { StringMethods } from './strings';

const DOUBLE = typeNamed('Double');
const LONG = typeNamed('Long');
const STRING = typeNamed('String');
const BOOLEAN = typeNamed('Boolean');

const isGlobal = (x: ExpressionWriter, n: B.Node, name: string): boolean =>
	n.type === 'Identifier' && n.name === name && !x.proc.lookup(name) && !x.ctx.imported.has(name);

const isDynamicReceiver = (type: VbaType | null): boolean =>
	!type || (type.name === 'Variant' && !type.array && !type.list && !type.object);

/** Methods only strings have, so a receiver of unknown type that calls one is a string. */
const STRING_ONLY = new Set([
	'toUpperCase',
	'toLowerCase',
	'trim',
	'trimStart',
	'trimEnd',
	'startsWith',
	'endsWith',
	'padStart',
	'padEnd',
	'repeat',
	'charAt',
	'charCodeAt',
	'codePointAt',
	'split',
	'replace',
	'replaceAll',
	'substring',
	'substr',
	'localeCompare',
	'normalize',
]);

/** Methods only numbers have. */
const NUMBER_ONLY = new Set(['toFixed', 'toPrecision', 'toExponential']);

/** Methods that strings and arrays share, with what decides when it runs. */
const AMBIGUOUS: ReadonlyMap<string, string> = new Map([
	['includes', 'Includes'],
	['indexOf', 'IndexOf'],
	['slice', 'Slice'],
	['concat', 'Concat'],
]);

export class LibraryWriter {
	readonly strings: StringMethods;
	readonly arrays: ArrayMethods;
	readonly numbers: NumberFunctions;

	constructor(private readonly x: ExpressionWriter) {
		this.strings = new StringMethods(x);
		this.arrays = new ArrayMethods(x);
		this.numbers = new NumberFunctions(x, (e) => this.text(e));
	}

	private get support() {
		return this.x.ctx.generated.support;
	}

	private get handwritten(): boolean {
		return this.x.ctx.handwritten;
	}

	/** `xs.length`, `s.length`, `s[i]`, `Math.PI`. */
	member(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		const o = e.object;
		if (isGlobal(this.x, o, 'Math') && !e.computed && e.property.type === 'Identifier') {
			if (e.property.name === 'PI') return atom('3.14159265358979');
			if (e.property.name === 'E') return atom('Exp(1)');
			return null;
		}
		const t = this.x.kindOf(o);
		if (e.computed) {
			if (isString(t) && !t?.array && this.handwritten)
				return this.strings.index(this.x.write(o), e.property as B.Expression);
			return null;
		}
		if (e.property.type !== 'Identifier' || e.property.name !== 'length') return null;
		const counted = this.countOf(o);
		if (counted) return counted;
		if (t?.list) return atom(`${this.support.call('ArrayLength')}(${this.x.text(o)})`);
		if (isString(t)) return atom(`Len(${this.x.text(o)})`);
		if (t?.array && this.handwritten)
			return atom(`${this.support.call('ArrayLength')}(${this.x.text(o)})`);
		if (!t && this.handwritten) return atom(`${this.support.call('Length')}(${this.x.text(o)})`);
		return null;
	}

	/** `Object.keys(o).length`: the count of the Dictionary. */
	private countOf(e: B.Node): Out | null {
		if (!this.handwritten || e.type !== 'CallExpression') return null;
		const { callee, arguments: args } = e;
		if (callee.type !== 'MemberExpression' || callee.computed || args.length !== 1) return null;
		if (!isGlobal(this.x, callee.object, 'Object') || callee.property.type !== 'Identifier')
			return null;
		if (!/^(?:keys|values|entries)$/.test(callee.property.name)) return null;
		const of = args[0] as B.Expression;
		const isRecord = this.x.kindOf(of)?.dict === 'record' && !this.x.classOf(of);
		return isRecord ? atom(`${wrap(this.x.write(of), PREC.atom)}.Count`) : null;
	}

	/** `Math.PI` and `Math.E`. */
	memberType(e: B.MemberExpression | B.OptionalMemberExpression): VbaType | null {
		const isConstant = e.property.type === 'Identifier' && /^(?:PI|E)$/.test(e.property.name);
		return isConstant && !e.computed && isGlobal(this.x, e.object, 'Math') ? DOUBLE : null;
	}

	/** Why a call of a library method that nothing has a VBA form for is refused, or null. */
	unknown(e: B.CallExpression): string | null {
		const c = e.callee;
		if (!this.handwritten || c.type !== 'MemberExpression' || c.computed) return null;
		if (c.property.type !== 'Identifier') return null;
		const { name } = c.property;
		for (const o of ['Object', 'Array', 'Number', 'String', 'JSON'])
			if (isGlobal(this.x, c.object, o)) return `${o}.${name} has no VBA form`;
		const t = this.x.kindOf(c.object);
		if (!t || t.object || t.dict) return null;
		const of =
			t.list || t.array ? 'an array' : isString(t) ? 'text' : isNumber(t.name) ? 'a number' : null;
		return of && `The method ${name} of ${of} has no VBA form`;
	}

	/** A library call with a VBA form, or null. */
	call(e: B.CallExpression): Out | null {
		const c = e.callee;
		const args = e.arguments as B.Expression[];
		if (c.type === 'Identifier') return this.numbers.global(e, c.name, args);
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		const name = c.property.name;
		const o = c.object;
		if (isGlobal(this.x, o, 'Math')) return this.numbers.math(e, name, args);
		if (isGlobal(this.x, o, 'Number')) return this.numbers.number(name, args);
		if (isGlobal(this.x, o, 'String')) return this.strings.staticCall(name, args);
		if (isGlobal(this.x, o, 'Array')) return this.arrayStatic(name, args);
		if (isGlobal(this.x, o, 'console')) return null;
		if (isGlobal(this.x, o, 'JSON')) return jsonCall(this.x, e, name, args);
		const t = this.x.kindOf(o);
		if (t?.dict || this.x.classOf(o)) return null;
		if (isString(t) && !t?.list) return this.strings.call(e, name, this.x.write(o));
		if (t?.list || (t?.array && this.handwritten)) return this.arrays.call(e, name, o);
		if (isNumber(t?.name ?? '') && !t?.array) return this.numbers.method(name, o, args);
		if (!isDynamicReceiver(t) || !this.handwritten) return null;
		// A receiver of unknown type: an array for array-only methods, a string for string-only
		// ones, else decided when it runs.
		if (ARRAY_ONLY.has(name)) return this.arrays.call(e, name, o);
		if (STRING_ONLY.has(name)) return this.strings.call(e, name, this.x.write(o));
		const isRadix = name === 'toString' && args.length === 1;
		if ((NUMBER_ONLY.has(name) || isRadix) && !this.x.ctx.program.keys.isKey(name))
			return this.numbers.method(name, o, args);
		if (name === 'lastIndexOf') {
			if (e.arguments.length > 2 || e.arguments.some((arg) => arg.type === 'SpreadElement'))
				return this.x.unsupported(e, 'Dynamic lastIndexOf accepts at most two scalar arguments');
			const subject = this.x.text(o);
			const list = this.x.calls.args(e.arguments, undefined, true);
			const args = list === '' ? subject : `${subject}, ${list}`;
			return atom(`${this.support.call('LastIndexOf')}(${args})`);
		}
		return this.ambiguous(name, o, args);
	}

	/** A method that strings and arrays share, on a value of unknown type. */
	private ambiguous(name: string, o: B.Expression, args: readonly B.Expression[]): Out | null {
		if (name === 'toString' && !args.length) return this.text(o);
		const proc = name === 'at' && args.length === 1 ? this.x.ctx.program.keys.atReader : AMBIGUOUS.get(name);
		if (!proc) return null;
		const list = [this.x.text(o), ...args.map((a) => this.x.text(a))].join(', ');
		const out = atom(`${this.support.call(proc)}(${list})`);
		return out;
	}

	callStatement(e: B.CallExpression): string[] | null {
		const c = e.callee;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		const o = c.object;
		if (isGlobal(this.x, o, 'console'))
			return consoleCall(this.x, e, c.property.name, (a) => this.text(a));
		const t = this.x.kindOf(o);
		if (t?.dict || this.x.classOf(o) || isString(t)) return null;
		if (
			t?.list ||
			(t?.array && this.handwritten) ||
			(isDynamicReceiver(t) && this.handwritten && ARRAY_ONLY.has(c.property.name))
		)
			return this.arrays.callStatement(e, c.property.name, o);
		return null;
	}

	resultType(e: B.CallExpression): VbaType | null {
		const c = e.callee;
		if (c.type === 'Identifier') {
			if (['parseInt', 'parseFloat', 'Number'].includes(c.name)) return DOUBLE;
			if (c.name === 'String') return STRING;
			if (c.name === 'BigInt') return BIGINT;
			if (c.name === 'isNaN' || c.name === 'isFinite' || c.name === 'Boolean') return BOOLEAN;
			return null;
		}
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		const name = c.property.name;
		if (isGlobal(this.x, c.object, 'Math'))
			return name === 'random' ? DOUBLE : name === 'max' || name === 'min' ? null : DOUBLE;
		if (isGlobal(this.x, c.object, 'Number')) return name.startsWith('is') ? BOOLEAN : DOUBLE;
		if (isGlobal(this.x, c.object, 'String')) return STRING;
		if (isGlobal(this.x, c.object, 'JSON')) {
			if (name !== 'stringify') return JSON_VALUE;
			// (`JSON.stringify(undefined)` is undefined.)
			const given = e.arguments[0] && this.x.kindOf(e.arguments[0]);
			const isAny =
				given?.name === 'Variant' && !given.list && !given.dict && !given.array && !given.json;
			return given?.missing || isAny ? { ...STRING, missing: true } : STRING;
		}
		if (isGlobal(this.x, c.object, 'Array')) {
			if (name === 'isArray') return BOOLEAN;
			const from = name === 'from' && e.arguments.length === 1 ? e.arguments[0] : null;
			const items = from && this.x.kindOf(from)?.list;
			return items ? listType(items) : null;
		}
		if (isGlobal(this.x, c.object, 'Object')) {
			if (
				name === 'fromEntries' ||
				name === 'create' ||
				name === 'assign'
			)
				return dictType('record');
			if (name === 'freeze' || name === 'seal')
				return (e.arguments[0] && this.x.kindOf(e.arguments[0])) ?? dictType('record');
			if (name === 'keys' || name === 'values' || name === 'entries') return listType();
			return null;
		}
		const t = this.x.kindOf(c.object);
		if (isString(t) && !t?.list) return this.strings.resultType(name);
		if (t?.list || (!t && this.handwritten && ARRAY_ONLY.has(name)))
			return this.arrays.resultType(name, t);
		if (isNumber(t?.name ?? '') && (name === 'toFixed' || name === 'toString')) return STRING;
		if (this.handwritten && isDynamicReceiver(t) && NUMBER_ONLY.has(name)) return STRING;
		if (this.handwritten && isDynamicReceiver(t) && STRING_ONLY.has(name))
			return this.strings.resultType(name);
		if (!t && this.handwritten && name === 'includes') return BOOLEAN;
		if (!t && this.handwritten && name === 'indexOf') return LONG;
		if (this.handwritten && name === 'lastIndexOf' && isDynamicReceiver(t)) return LONG;
		return null;
	}

	private arrayStatic(name: string, args: readonly B.Expression[]): Out | null {
		const [given] = args;
		const a = given && this.x.sub.inside.inside(given);
		if (name === 'isArray' && given) return this.x.sub.types.isArray(given, this.x.write(given));
		if (name === 'of') return atom(`Array(${this.x.calls.args(args)})`);
		if (name === 'from' && a) return this.arrayFrom(a);
		return null;
	}

	/**
	 * `Array.from(source)`: a Dictionary's keys (a Set's items), a string's characters, `n` Empty
	 * items for `{ length: n }`, else a copy of the array.
	 */
	arrayFrom(a: B.Expression): Out | null {
		if (a.type === 'ObjectExpression') {
			const length = a.properties.find(
				(p): p is B.ObjectProperty =>
					p.type === 'ObjectProperty' &&
					!p.computed &&
					p.key.type === 'Identifier' &&
					p.key.name === 'length',
			);
			if (!length || a.properties.length !== 1) return null;
			return atom(`${this.support.call('NewArray')}(${this.x.text(length.value as B.Expression)})`);
		}
		const t = this.x.kindOf(a);
		const items = this.x.sub.regexps.items(a);
		if (items) return atom(items);
		if (t?.dict === 'map' && this.x.ctx.handwritten)
			return atom(`${this.support.call('Entries')}(${this.x.text(a)})`);
		if (t?.dict) return atom(`${wrap(this.x.write(a), PREC.atom)}.Keys`);
		if (isString(t)) return atom(`${this.support.call('StrLetters')}(${this.x.text(a)})`);
		if (this.x.types.isUnknown(a))
			return atom(
				`${this.support.call('ArrayConcat')}(${this.x.sub.unknown.walked(a, this.x.text(a))})`,
			);
		return atom(`${this.support.call('ArraySlice')}(${this.x.text(a)})`);
	}

	/** A value as text, as TypeScript writes it (`true`, `undefined`, `1,2`). */
	text(e: B.Expression): Out {
		const t = this.x.kindOf(e);
		if (t?.symbol) return this.x.sub.support.symbolText(e);
		const date = this.x.sub.dates.refusedText(e);
		if (date) return date;
		const o = this.x.write(e);
		if (isString(t) && !t?.list && !t?.missing && !this.x.sub.regexps.mayBeMissing(e)) return o;
		if (t?.regex) return this.x.sub.regexps.text(o);
		if (t?.big) return this.x.sub.bigints.text(o);
		if (t?.nan) return atom(`${this.support.call('TextOfNumber')}(${o.text})`);
		if (t && isNumber(t.name) && !t.array && !t.list && !t.missing) return atom(`CStr(${o.text})`);
		const text = t?.undef ? this.x.valueText(e) : o.text;
		if (this.handwritten && (!t || t.object || t.name === 'Variant') && !t?.dict && !t?.list)
			if (this.x.ctx.program.hasToString)
				return atom(`${this.support.call('ObjectText')}(${text})`);
		return atom(`${this.support.call('ToText')}(${text})`);
	}

	/** A value inside a template literal: itself when it is text or a number, else `ToText`. */
	templatePart(e: B.Expression): Out {
		const t = this.x.kindOf(e);
		const plain = t && (isNumber(t.name) || isString(t)) && !t.list && !t.array && !t.missing;
		if (!this.handwritten || (plain && !this.x.sub.regexps.mayBeMissing(e))) return this.x.write(e);
		return this.text(e);
	}

	/** `a << b`, `a >> b`, `a >>> b`: multiplication and division by powers of 2. */
	shift(e: B.BinaryExpression | B.LogicalExpression, l: Out, r: Out): Out {
		const pow = binaryOut('^', atom('2'), r);
		switch (e.operator) {
			case '<<':
				this.x.ctx.substitute(e, '<< is a multiplication by a power of 2 (no 32-bit wrap-around)');
				return binaryOut('*', l, pow);
			case '>>>':
				return atom(`${this.support.call('ShiftRightZero')}(${l.text}, ${r.text})`);
			case '>>':
				this.x.ctx.substitute(e, '>> is Int of a division by a power of 2 (no 32-bit wrap-around)');
				return atom(`Int(${binaryOut('/', l, pow).text})`);
			default:
				return this.x.unsupported(e, `The ${e.operator} operator has no VBA form`);
		}
	}
}
