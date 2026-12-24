// A Date as VBA's: `new Date()` is `Now`, `new Date(y, m, d, ...)` is `DateSerial` and `TimeSerial`,
// and the local getters are `Year`, `Month` and the like. Both hold the time of the machine's own
// zone; what needs another zone, milliseconds or text read as a date is refused.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, binaryOut, wrap, PREC, type Out } from '../syntax';
import { FOR_DATES } from '../support-dates';
import { typeNamed, type VbaType } from '../types';

const DATE = typeNamed('Date');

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
			this.x.ctx.substitute(e, 'new Date() is Now, which has no milliseconds');
			return atom('Now');
		}
		const [year] = args;
		const small = year?.type !== 'NumericLiteral' || year.value >= 100;
		if (
			args.length < 2 ||
			args.length > 6 ||
			!small ||
			args.some((a) => a.type === ('SpreadElement' as string))
		)
			return this.x.unsupported(
				e,
				'A Date has a VBA form when it is made without arguments, or from a year (over 99), a month and up to a second: write its fields',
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

	call(e: B.CallExpression): Out | null {
		const c = e.callee;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		const { name } = c.property;
		if (this.isDate(c.object) && !this.x.proc.lookup('Date'))
			return this.x.unsupported(
				e,
				`Date.${name} has no VBA form: use Now or Timer, which gives the seconds since midnight`,
			);
		if (!this.x.ctx.handwritten || !this.isValue(c.object)) return null;
		const getter = GETTERS[name];
		if (getter) return getter(this.x.text(c.object as B.Expression));
		return this.x.unsupported(
			e,
			`${name} of a Date has no VBA form: the local getters (getFullYear, getMonth, ...) and toLocaleString have one`,
		);
	}

	/** An operator VBA would work out from the number of days a Date is, or null when it may. */
	binary(e: B.BinaryExpression): Out | null {
		if (!this.x.ctx.handwritten || e.left.type === 'PrivateName') return null;
		const [l, r] = [this.isValue(e.left), this.isValue(e.right)];
		if (!l && !r) return null;
		if (/^[<>]=?$/.test(e.operator) && l && r) return null;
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

	/** Whether an expression is a Date, reported when something asks for its number or its text. */
	refused(e: B.Node, what: string): Out | null {
		if (!this.x.ctx.handwritten || !this.isValue(e)) return null;
		return this.x.unsupported(
			e,
			`The ${what} of a Date has no VBA form (it is a moment in universal time): write it with toLocaleString or its fields`,
		);
	}

	private isValue(e: B.Node): boolean {
		const t = this.x.kindOf(e);
		return t?.name === 'Date' && !t.array && !t.list;
	}

	type(e: B.Node): VbaType | null {
		if (e.type === 'NewExpression') return this.isDate(e.callee) ? DATE : null;
		if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
		const c = e.callee;
		if (c.computed || c.property.type !== 'Identifier' || !(c.property.name in GETTERS))
			return null;
		return this.isValue(c.object) ? typeNamed('Long') : null;
	}
}
