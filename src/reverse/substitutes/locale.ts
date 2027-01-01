// `x.toLocaleString(locale, options)` of a number or a date, and what a formatter of `Intl` became
// (desugar/formatters.ts). With a constant locale and constant options the text does not depend on
// the machine; without a locale it follows the settings of Windows, as TypeScript follows its own.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Formatting } from '../desugar/formatters';
import type { ExpressionWriter } from '../expressions';
import { atom, stringOut, type Out } from '../syntax';
import { typeNamed, type VbaType } from '../types';
import { datePattern, numberPattern, type DateKind, type Options } from './locale-patterns';
import { isNumber } from './numbers';

const METHODS = /^toLocale(?:Date|Time)?String$/;
/** Options that only the text of a number has. */
const DIGITS =
	/^(?:m(?:in|ax)imum(?:Integer|Fraction|Significant)Digits|style|useGrouping|currency)$/;
const REFUSED =
	'needs a constant locale and constant options that say the same for every value (no unit, currency name, compact or scientific notation, other digits, time zone or era): build the text with Format';

/** The method of a call this family writes, or null. */
const methodOf = (e: B.CallExpression): string | null => {
	const c = e.callee;
	if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier') return null;
	return METHODS.test(c.property.name) ? c.property.name : null;
};

export class LocaleTexts {
	constructor(private readonly x: ExpressionWriter) {}

	resultType(e: B.CallExpression): VbaType | null {
		return this.x.ctx.handwritten && methodOf(e) ? typeNamed('String') : null;
	}

	call(e: B.CallExpression): Out | null {
		const method = methodOf(e);
		if (method === null || !this.x.ctx.handwritten) return null;
		const value = (e.callee as B.MemberExpression).object as B.Expression;
		const type = this.x.kindOf(value);
		const kind = this.kind(e, method, type);
		if (kind === null)
			return type && this.x.classOf(value)
				? null
				: this.x.unsupported(
						e,
						`${method} has a VBA form for a number or a date: give the value a type`,
					);
		const locale = this.locale(e.arguments[0]);
		const options = this.options(e.arguments[1]);
		if (locale === null || options === null) return this.x.unsupported(e, `${method} ${REFUSED}`);
		const text = this.x.text(value);
		const made =
			kind === 'number'
				? this.number(text, locale, options)
				: this.date(
						text,
						locale,
						options,
						(e as Formatting).formats ? 'format' : (method as DateKind),
					);
		return made ?? this.x.unsupported(e, `${method} ${REFUSED}`);
	}

	private kind(
		e: B.CallExpression,
		method: string,
		type: VbaType | null,
	): 'number' | 'date' | null {
		const { formats } = e as Formatting;
		if (formats === 'date')
			return type?.name === 'Date' && !type.array && !type.list ? 'date' : null;
		if (formats)
			return type?.object || type?.array || type?.list || type?.name === 'Date' ? null : formats;
		if (type?.array || type?.list) return null;
		if (type?.name === 'Date') return 'date';
		if (type && isNumber(type.name)) return method === 'toLocaleString' ? 'number' : null;
		if (type?.object) return null;
		if (method !== 'toLocaleString') return 'date';
		let said: B.Node = (e.callee as B.MemberExpression).object;
		while (said.type === 'ParenthesizedExpression') said = said.expression;
		if (said.type === 'TSAsExpression' && said.typeAnnotation.type === 'TSNumberKeyword')
			return 'number';
		// (`xs[0]!` of a list of numbers.)
		const item = this.x.ctx.program.statics.of(plain(said));
		if (item && !item.list && !item.array && !item.object && isNumber(item.name)) return 'number';
		// `string | number`, told apart by a `typeof`: only a number has digits to choose.
		const value = (e.callee as B.MemberExpression).object;
		const isDigits = (n: B.Node): boolean =>
			n.type === 'ObjectProperty' && n.key.type === 'Identifier' && DIGITS.test(n.key.name);
		const [, options] = e.arguments;
		return (options?.type === 'ObjectExpression' && options.properties.some(isDigits)) ||
			this.x.ctx.program.statics.isTestedNumber(value)
			? 'number'
			: null;
	}

	private number(value: string, locale: string, options: Options): Out | null {
		const system = locale === '';
		const p = numberPattern(system ? 'en-US' : locale, options);
		// Where a currency stands is the locale's.
		if (!p || (system && options.style === 'currency')) return null;
		if (system) this.noteSystem(value);
		const defaults = ['', '', '', '', '-', '', 3, 4, 1, false];
		const given = [
			...(system ? ['', ''] : [p.decimal, p.group]),
			...[p.before, p.after, p.beforeNegative, p.afterNegative],
			...[p.size, p.from, p.whole, p.percent],
		];
		while (given.length && given.at(-1) === defaults[given.length - 1]) given.pop();
		const args = [value, String(p.least), String(p.most), ...given.map((g) => literal(g))];
		return atom(`${this.x.ctx.generated.support.call('NumberText')}(${args.join(', ')})`);
	}

	private date(value: string, locale: string, options: Options, kind: DateKind): Out | null {
		if (locale === '') {
			if (Object.keys(options).length) return null;
			this.noteSystem(value);
			const [day, time] = [
				`FormatDateTime(${value}, vbShortDate)`,
				`FormatDateTime(${value}, vbLongTime)`,
			];
			if (kind === 'toLocaleTimeString') return atom(time);
			return kind === 'toLocaleString' ? atom(`(${day} & " " & ${time})`) : atom(day);
		}
		const p = datePattern(locale, options, kind);
		if (!p) return null;
		const used = p.parts.some((f, i) => i % 2 === 0 && /^[NEa]$/.test(f));
		const args = [
			value,
			used ? literal(p.names.join('|')) : '""',
			...p.parts.map((f) => literal(f)),
		];
		return atom(`${this.x.ctx.generated.support.call('DateText')}(${args.join(', ')})`);
	}

	private noteSystem(_value: string): void {
		this.x.ctx.substituteOnce(
			{ loc: null },
			'toLocaleString without a locale follows the settings of the system, as the regional settings of Windows give them',
		);
	}

	/** A constant locale, '' for none, null for one that is no constant. */
	private locale(e: B.Node | undefined): string | null {
		if (!e || (e.type === 'Identifier' && e.name === 'undefined')) return '';
		if (e.type === 'ArrayExpression' && e.elements.length === 1)
			return this.locale(e.elements[0] ?? undefined);
		const c = this.constant(e);
		return c?.type === 'StringLiteral' && c.value ? c.value : null;
	}

	private options(e: B.Node | undefined): Options | null {
		if (!e || (e.type === 'Identifier' && e.name === 'undefined')) return {};
		const o = this.constant(e);
		if (o?.type !== 'ObjectExpression') return null;
		const out: Record<string, string | number | boolean> = {};
		for (const p of o.properties) {
			if (p.type !== 'ObjectProperty' || p.computed || p.key.type !== 'Identifier') return null;
			const v = this.constant(p.value);
			if (
				v?.type === 'StringLiteral' ||
				v?.type === 'NumericLiteral' ||
				v?.type === 'BooleanLiteral'
			)
				out[p.key.name] = v.value;
			else return null;
		}
		return out;
	}

	/** A literal, or what a constant of the module that is not shadowed was given. */
	private constant(e: B.Node): B.Node | null {
		if (e.type === 'TSAsExpression' || e.type === 'TSSatisfiesExpression')
			return this.constant(e.expression);
		if (e.type !== 'Identifier') return e;
		if (this.x.proc.locals.has(e.name.toLowerCase())) return null;
		for (const s of this.x.ctx.info.source.program?.body ?? []) {
			const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
			if (d.type !== 'VariableDeclaration' || d.kind !== 'const') continue;
			for (const v of d.declarations)
				if (v.id.type === 'Identifier' && v.id.name === e.name && v.init)
					return v.init.type === 'Identifier' ? null : this.constant(v.init);
		}
		return null;
	}
}

/** A constant as VBA has it; what is not ASCII is written with ChrW, as a module's file is ANSI. */
function literal(value: string | number | boolean): string {
	if (typeof value !== 'string')
		return value === true ? 'True' : value === false ? 'False' : String(value);
	const parts = value.match(/[\x20-\x7e]+|[^\x20-\x7e]/g) ?? [''];
	return parts
		.map((p) => (/^[\x20-\x7e]*$/.test(p) ? stringOut(p).text : `ChrW(${p.charCodeAt(0)})`))
		.join(' & ');
}
