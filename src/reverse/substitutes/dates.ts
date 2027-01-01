// A Date as VBA's: `new Date()` is `Now`, `new Date(y, m, d, ...)` is `DateSerial` and `TimeSerial`,
// and the getters are `Year`, `Month` and the like. A VBA Date has no zone, so the program runs as
// TypeScript does where the zone is UTC: its moment, ISO text and text read as a date are procedures
// of the support module (support-dates.ts). The setters are stores (desugar/date-methods.ts).
import type * as B from '@babel/types';
import type { DateCall } from '../desugar/date-methods';
import { supportName } from '../desugar/support-call';
import { find } from '../desugar/rewrite';
import type { ExpressionWriter } from '../expressions';
import { isPlainNumber } from '../sums';
import { atom, binaryOut, wrap, PREC, type Out } from '../syntax';
import { FOR_DATES } from '../support-dates';
import { typeNamed, type VbaType } from '../types';

const DATE = typeNamed('Date');
const NUMBER = typeNamed('Double');
const ZONE =
	"A Date is VBA's, the time of the PC, which stands for universal time: getTime, toISOString and text with a time zone give what they give where the zone is UTC";

const getterOf = (name: string): ((d: string) => Out) | undefined => {
	const local = name.replace('getUTC', 'get');
	return Object.hasOwn(GETTERS, local) ? GETTERS[local] : undefined;
};

/** Methods of a Date that a procedure of the support module does. */
const PROCEDURES: ReadonlyMap<string, readonly [name: string, type: string]> = new Map([
	['getTime', ['DateMs', 'Double']],
	['valueOf', ['DateMs', 'Double']],
	['toISOString', ['IsoText', 'String']],
	['toJSON', ['IsoText', 'String']],
]);

/** The English names `toDateString` writes, as DateText takes them. */
const NAMES = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Sun|Mon|Tue|Wed|Thu|Fri|Sat|AM|PM';

/** Names that make moments with milliseconds. */
const FINE = /^(?:now|setTime|setMilliseconds|setUTCMilliseconds)$/;

const fine = new WeakMap<object, boolean>();

/** What each getter is, for the text of the date. */
const GETTERS: Readonly<Record<string, (d: string) => Out>> = {
	getFullYear: (d) => atom(`Year(${d})`),
	getMonth: (d) => binaryOut('-', atom(`Month(${d})`), atom('1')),
	getDate: (d) => atom(`Day(${d})`),
	getDay: (d) => binaryOut('-', atom(`Weekday(${d}, vbSunday)`), atom('1')),
	getHours: (d) => atom(`Hour(${d})`),
	getMinutes: (d) => atom(`Minute(${d})`),
	getSeconds: (d) => atom(`Second(${d})`),
};

const isNewDate = (e: B.Node | undefined): boolean =>
	e?.type === 'NewExpression' && e.callee.type === 'Identifier' && e.callee.name === 'Date';

export class Dates {
	constructor(private readonly x: ExpressionWriter) {}

	/** Whether a name is TypeScript's `Date`, not one of the program. */
	private isDate(e: B.Node): boolean {
		return (
			this.x.ctx.handwritten &&
			e.type === 'Identifier' &&
			e.name === 'Date' &&
			!this.x.ctx.imported.has('Date') &&
			!this.x.ctx.program.classes.has('date')
		);
	}

	newObject(e: B.NewExpression): Out | null {
		if (!this.isDate(e.callee)) return null;
		this.x.ctx.generated.support.replace(FOR_DATES);
		const args = e.arguments as B.Expression[];
		if (args.length === 0) {
			if (this.isFine()) return this.procedure('DateFromMs', `${this.name('NowMs')}()`);
			this.x.ctx.substitute(e, 'new Date() is Now, which has no milliseconds');
			return atom('Now');
		}
		const [year] = args;
		if (args.length === 1 && year && year.type !== ('SpreadElement' as string))
			return this.of(e, year);
		// (Before 1900 a VBA Date with a time is no sum of the two.)
		const isLate = year?.type === 'NumericLiteral' && year.value >= 1900;
		if (args.length === 7 || (args.length > 3 && args.length < 7 && !isLate))
			return this.procedure('DateFromMs', this.procedure('TimeOf', this.x.calls.args(args)).text);
		const small = year?.type !== 'NumericLiteral' || year.value >= 100;
		if (
			args.length < 2 ||
			args.length > 7 ||
			!small ||
			args.some((a) => a.type === ('SpreadElement' as string))
		)
			return this.x.unsupported(
				e,
				'A Date has a VBA form when it is made from nothing, a value, or a year (over 99), a month and up to a millisecond: write its fields',
			);
		this.x.ctx.substituteOnce(
			e,
			"A Date is VBA's: whole seconds of the local time. A year below 100 that is only known at run time is one of 1930 to 2029 here",
		);
		const part = (i: number, otherwise: string): string =>
			args[i] ? this.x.text(args[i] as B.Expression) : otherwise;
		const month = args[1] as B.Expression;
		const one =
			month.type === 'NumericLiteral'
				? String(month.value + 1)
				: `${wrap(this.x.write(month), PREC.add)} + 1`;
		const day = `DateSerial(${part(0, '')}, ${one}, ${part(2, '1')})`;
		if (args.length < 4) return atom(day);
		return binaryOut(
			'+',
			atom(day),
			atom(`TimeSerial(${part(3, '0')}, ${part(4, '0')}, ${part(5, '0')})`),
		);
	}

	/** `new Date(value)`: a copy of a date, text read as one, or a number of milliseconds. */
	private of(e: B.NewExpression, value: B.Expression): Out {
		if (this.isValue(value)) return this.x.write(value);
		this.x.ctx.substituteOnce(e, ZONE);
		const t = this.x.kindOf(value);
		const from = isPlainNumber(t) ? 'DateFromMs' : t?.name === 'String' ? 'ParseDate' : 'ToDate';
		return this.procedure(from, this.x.text(value));
	}

	private name(procedure: string): string {
		return this.x.ctx.generated.support.call(procedure);
	}

	private procedure(name: string, args: string): Out {
		return atom(`${this.name(name)}(${args})`);
	}

	/** Whether the program makes moments with milliseconds, which `Second` and the like round. */
	private isFine(): boolean {
		const { program } = this.x.ctx;
		let known = fine.get(program);
		if (known === undefined) {
			known = program.files.some(({ source }) => source.program && this.hasFine(source.program));
			fine.set(program, known);
		}
		return known;
	}

	private hasFine(root: B.Node): boolean {
		return !!find(root, (n): n is B.Node => {
			if (n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier')
				return FINE.test(n.property.name);
			if (supportName(n) === 'DateWith') {
				const field = (n as B.CallExpression).arguments[1];
				return field?.type === 'StringLiteral' && field.value === 'ms';
			}
			if (n.type !== 'NewExpression' || !this.isDate(n.callee)) return false;
			const [value] = n.arguments;
			if (n.arguments.length !== 1) return n.arguments.length === 7;
			if (value?.type === 'StringLiteral') return value.value.includes('.');
			return !isNewDate(value) && this.x.ctx.program.statics.of(value)?.name !== 'Date';
		}).length;
	}

	/** `Date.now()`, `Date.UTC(y, m, ...)` and `Date.parse(text)`. */
	private ofLibrary(e: B.CallExpression, name: string): Out {
		this.x.ctx.substituteOnce(e, ZONE);
		const args = this.x.calls.args(e.arguments);
		if (name === 'now') return atom(`${this.name('NowMs')}()`);
		if (name === 'UTC' && e.arguments.length > 1) return this.procedure('TimeOf', args);
		if (name === 'parse') return this.procedure('DateMs', this.procedure('ParseDate', args).text);
		return this.x.unsupported(e, `Date.${name} has no VBA form: write it with now, UTC or parse`);
	}

	call(e: B.CallExpression): Out | null {
		const c = e.callee;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		const { name } = c.property;
		if (this.isDate(c.object) && !this.x.proc.lookup('Date')) return this.ofLibrary(e, name);
		if (!this.x.ctx.handwritten || !this.isOfDate(e, c.object)) return null;
		const value = this.x.text(c.object as B.Expression);
		const getter = getterOf(name);
		if (getter) return getter(this.isFine() ? this.procedure('WholeSecond', value).text : value);
		const procedure = PROCEDURES.get(name);
		if (procedure || name.endsWith('Milliseconds')) this.x.ctx.substituteOnce(e, ZONE);
		if (procedure) return this.procedure(procedure[0], value);
		if (/^get(?:UTC)?Milliseconds$/.test(name))
			return this.procedure('JsRemainder', `${this.procedure('DateMs', value).text}, 1000`);
		if (name === 'getTimezoneOffset') return atom('0');
		if (name === 'toDateString')
			return this.procedure(
				'DateText',
				`${value}, "${NAMES}", "E", " ", "N", " ", "dd", " ", "y"`,
			);
		return this.x.unsupported(
			e,
			name.startsWith('set')
				? `${name} has a VBA form for a variable that new Date(...) made and that nothing else holds: a VBA Date is a value, so work on a copy (const d = new Date(other))`
				: `${name} of a Date has no VBA form: the getters (getFullYear, getMonth, ...), toISOString and toLocaleString have one`,
		);
	}

	/** An operator VBA would work out from the number of days a Date is, or null when it may. */
	binary(e: B.BinaryExpression): Out | null {
		if (!this.x.ctx.handwritten || e.left.type === 'PrivateName') return null;
		if (e.operator === 'instanceof' && this.isDate(e.right))
			return binaryOut('=', atom(`VarType(${this.x.text(e.left)})`), atom('vbDate'));
		const [l, r] = [this.isValue(e.left), this.isValue(e.right)];
		if (!l && !r) return null;
		if (/^[<>]=?$/.test(e.operator) && l && r) return null;
		if (/^(?:[-*/]|[<>]=?)$/.test(e.operator)) {
			this.x.ctx.substituteOnce(e, ZONE);
			const min = /[*/]/.test(e.operator)
				? PREC.mul
				: e.operator === '-'
					? PREC.add
					: PREC.compare;
			const side = (n: B.Node, isDate: boolean): Out => {
				const o = this.x.write(n as B.Expression);
				if (!isDate && isPlainNumber(this.x.kindOf(n))) return o;
				return this.procedure('DateMs', isDate ? o.text : this.procedure('ToDate', o.text).text);
			};
			const right = side(e.right, r);
			return binaryOut(
				e.operator,
				side(e.left, l),
				right.prec <= min ? atom(`(${right.text})`) : right,
			);
		}
		if (/^[!=]==?$/.test(e.operator)) {
			const other = l ? e.right : e.left;
			if (
				other.type === 'NullLiteral' ||
				(other.type === 'Identifier' && other.name === 'undefined')
			)
				return null;
			return this.x.unsupported(
				e,
				'=== of two Dates asks whether they are one object, and a VBA Date is a value: compare their fields, or < and >',
			);
		}
		return this.x.unsupported(
			e,
			`${e.operator} of a Date has no VBA form (TypeScript counts milliseconds, VBA days): use DateDiff or DateAdd, or the fields of the Date`,
		);
	}

	/** The number of a Date (`+d`), or null for another value. */
	number(e: B.Expression): Out | null {
		if (!this.x.ctx.handwritten || !this.isValue(e)) return null;
		this.x.ctx.substituteOnce(e, ZONE);
		return this.procedure('DateMs', this.x.text(e));
	}

	/** Reports a Date whose own text is asked for. */
	refusedText(e: B.Node): Out | null {
		if (!this.x.ctx.handwritten || !this.isValue(e)) return null;
		return this.x.unsupported(
			e,
			'The text of a Date has no VBA form (it names a time zone): write it with toISOString, toLocaleString or its fields',
		);
	}

	private isOfDate(e: DateCall, object: B.Node): boolean {
		return !!e.ofDate || this.isValue(object);
	}

	private isValue(e: B.Node): boolean {
		const t = this.x.kindOf(e);
		return t?.name === 'Date' && !t.array && !t.list;
	}

	type(e: B.Node): VbaType | null {
		if (e.type === 'NewExpression') return this.isDate(e.callee) ? DATE : null;
		if (e.type === 'BinaryExpression')
			return e.operator === '-' && (this.isValue(e.left) || this.isValue(e.right)) ? NUMBER : null;
		if (e.type === 'UnaryExpression')
			return /^[-+]$/.test(e.operator) && this.isValue(e.argument) ? NUMBER : null;
		if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
		const c = e.callee;
		if (c.computed || c.property.type !== 'Identifier') return null;
		const { name } = c.property;
		if (this.isDate(c.object)) return NUMBER;
		if (!this.isOfDate(e, c.object)) return null;
		if (getterOf(name)) return typeNamed('Long');
		const procedure = PROCEDURES.get(name);
		if (procedure) return typeNamed(procedure[1]);
		if (name === 'toDateString') return typeNamed('String');
		return /^get(?:UTCMilliseconds|Milliseconds|TimezoneOffset)$/.test(name) ? NUMBER : null;
	}
}
