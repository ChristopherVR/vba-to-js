// String methods as VBA's string functions. TypeScript counts from 0 and VBA from 1, so an index
// gains 1 on the way in and loses it on the way out
// (`s.indexOf(t)` is `InStr(1, s, t, vbBinaryCompare) - 1`). Comparisons are binary (case
// sensitive), as in TypeScript.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { find } from '../desugar/rewrite';
import type { ExpressionWriter } from '../expressions';
import { isNoText } from '../loose-items';
import { collation } from './collation';
import { ConstantArguments } from './constant-arguments';
import { atom, binaryOut, PREC, stringOut, wrap, type Out } from '../syntax';
import { listType, typeNamed, VARIANT, type VbaType } from '../types';
import { isString } from '../vba-types';

const STRING = typeNamed('String');
const LONG = typeNamed('Long');
const BOOLEAN = typeNamed('Boolean');

/** The type each string method gives. */
const RESULT: Readonly<Record<string, VbaType>> = {
	toUpperCase: STRING,
	toLowerCase: STRING,
	trim: STRING,
	trimStart: STRING,
	trimEnd: STRING,
	slice: STRING,
	substring: STRING,
	substr: STRING,
	at: VARIANT,
	charAt: STRING,
	replace: STRING,
	replaceAll: STRING,
	repeat: STRING,
	padStart: STRING,
	padEnd: STRING,
	concat: STRING,
	toString: STRING,
	includes: BOOLEAN,
	startsWith: BOOLEAN,
	endsWith: BOOLEAN,
	indexOf: LONG,
	lastIndexOf: LONG,
	charCodeAt: LONG,
	codePointAt: VARIANT,
	localeCompare: LONG,
	normalize: STRING,
	split: listType(STRING),
};

/** `i - 1` and `-1`: an index that can come before the first character. */
const isBefore = (i: B.Node): boolean =>
	(i.type === 'BinaryExpression' || i.type === 'UnaryExpression') && i.operator === '-';

export class StringMethods {
	constructor(private readonly x: ExpressionWriter) {}

	private get support() {
		return this.x.ctx.generated.support;
	}

	resultType(name: string): VbaType | null {
		return RESULT[name] ?? null;
	}

	/** `s[i]`: the character at `i`. */
	index(s: Out, i: B.Expression): Out {
		// (`s[i - 1]` can be the one before the first, which Mid$ refuses.)
		if (this.x.ctx.handwritten && isBefore(i))
			return atom(`CStr(${this.support.call('StrItem')}(${s.text}, ${this.x.write(i).text}))`);
		return atom(`Mid$(${s.text}, ${this.plusOne(i)}, 1)`);
	}

	/** `s[i] ?? ''`: past the end of a text VBA reads the empty text. */
	orNoText(e: B.LogicalExpression): Out | null {
		const { left, right } = e;
		if (left.type !== 'MemberExpression' || !left.computed || !isNoText(right)) return null;
		const t = this.x.kindOf(left.object);
		if (!this.x.ctx.handwritten || t?.missing || !(t?.plain || isString(t))) return null;
		if (t?.list || t?.array) return null;
		return this.index(this.x.write(left.object), left.property as B.Expression);
	}

	/** Whether a text surely has characters: VBA's Split gives no item for the empty text. */
	private hasText(n: B.Node, depth = 0): boolean {
		const e = plain(n);
		switch (e.type) {
			case 'StringLiteral':
				return e.value !== '';
			case 'TemplateLiteral':
				return e.quasis.some((q) => q.value.raw !== '');
			case 'BinaryExpression':
				return e.operator === '+' && (this.hasText(e.left) || this.hasText(e.right));
			case 'Identifier': {
				const b = depth < 3 ? this.x.ctx.program.statics.binding(e) : undefined;
				const init = b?.node.type === 'VariableDeclarator' ? b.node.init : null;
				return !!init && !b?.uses.some((u) => u.write) && this.hasText(init, depth + 1);
			}
			default:
				return false;
		}
	}

	/** An index as VBA's position: `i + 1`, folded for a literal. */
	private plusOne(i: B.Node): string {
		if (i.type === 'NumericLiteral') return String(i.value + 1);
		return binaryOut('+', this.x.write(i), atom('1')).text;
	}

	private indexOf(receiver: string, needle: string, position?: string): string {
		return `${this.support.call('StrIndexOf')}(${receiver}, ${needle}${position === undefined ? '' : `, ${position}`})`;
	}

	/** Whether a replacement may hold `$&`, `$$` and the like, which VBA's Replace takes as they are. */
	private hasPattern(by: B.Expression): boolean {
		const has = (n: B.Node): boolean =>
			find(n, (c): c is B.StringLiteral | B.TemplateElement =>
				/\$[$&`']/.test(
					c.type === 'StringLiteral' ? c.value : c.type === 'TemplateElement' ? c.value.raw : '',
				),
			).length > 0;
		if (by.type === 'StringLiteral') return has(by);
		if (!this.x.ctx.handwritten) return false;
		return this.x.ctx.program.files.some(
			(m) => m.handwritten && !!m.source.program && has(m.source.program),
		);
	}

	/** A string method call, or null when the name is not one. */
	call(e: B.CallExpression, name: string, s: Out): Out | null {
		const args = e.arguments as B.Expression[];
		const a = (i: number): string => this.x.text(args[i] as B.Expression);
		const has = (i: number): boolean => args.length > i;
		const str = s.text;
		switch (name) {
			case 'toUpperCase':
			case 'toLocaleUpperCase':
				return atom(`UCase$(${str})`);
			case 'toLowerCase':
			case 'toLocaleLowerCase':
				return atom(`LCase$(${str})`);
			case 'trim':
			case 'trimStart':
			case 'trimEnd':
				return atom(
					`${this.support.call('StrTrim')}(${str}, ${name === 'trimEnd' ? 'False' : 'True'}, ${name === 'trimStart' ? 'False' : 'True'})`,
				);
			case 'includes':
				return {
					text: `${this.indexOf(str, a(0), has(1) ? a(1) : undefined)} >= 0`,
					prec: PREC.compare,
				};
			case 'startsWith':
				return atom(
					`${this.support.call('StrStartsWith')}(${str}, ${a(0)}${has(1) ? `, ${a(1)}` : ''})`,
				);
			case 'endsWith':
				return atom(
					`${this.support.call('StrEndsWith')}(${str}, ${a(0)}${has(1) ? `, ${a(1)}` : ''})`,
				);
			case 'indexOf':
				return atom(this.indexOf(str, a(0), has(1) ? a(1) : undefined));
			case 'lastIndexOf':
				return atom(
					`${this.support.call('StrLastIndexOf')}(${str}, ${a(0)}${has(1) ? `, ${a(1)}` : ''})`,
				);
			case 'slice':
				return atom(
					`${this.support.call('StrSlice')}(${[str, ...args.map((_, i) => a(i))].join(', ')})`,
				);
			case 'substring':
				return atom(
					`${this.support.call('StrSubstring')}(${[str, ...args.map((_, i) => a(i))].join(', ')})`,
				);
			case 'substr':
				return atom(
					`${this.support.call('StrSubstr')}(${[str, ...args.map((_, i) => a(i))].join(', ')})`,
				);
			case 'at':
			case 'charAt':
			case 'codePointAt': {
				const helper = name === 'at' ? 'StrAt' : name === 'charAt' ? 'StrCharAt' : 'StrCodePointAt';
				return atom(`${this.support.call(helper)}(${str}${has(0) ? `, ${a(0)}` : ''})`);
			}
			case 'charCodeAt':
				// AscW is negative from U+8000 on.
				return binaryOut(
					'And',
					atom(`AscW(Mid$(${str}, ${has(0) ? this.plusOne(args[0] as B.Expression) : '1'}, 1))`),
					atom('&HFFFF&'),
				);
			case 'split': {
				const sep = args[0];
				if (
					sep?.type === 'StringLiteral' &&
					sep.value !== '' &&
					!has(1) &&
					(!this.x.ctx.handwritten || this.hasText((e.callee as B.MemberExpression).object))
				)
					return atom(`Split(${str}, ${a(0)})`);
				return atom(
					`${this.support.call('StrSplit')}(${[str, ...args.map((_, i) => a(i))].join(', ')})`,
				);
			}
			case 'replace':
			case 'replaceAll': {
				if (args[1] && this.hasPattern(args[1]))
					return atom(
						`${this.support.call('StrReplace')}(${str}, ${a(0)}, ${a(1)}, ${name === 'replace' ? 'False' : 'True'})`,
					);
				const count = name === 'replace' ? ', 1, 1' : '';
				return atom(`Replace(${str}, ${a(0)}, ${a(1)}${count})`);
			}
			case 'repeat':
				return atom(`${this.support.call('StrRepeat')}(${str}${has(0) ? `, ${a(0)}` : ''})`);
			case 'padStart':
			case 'padEnd': {
				const head = [str, name === 'padStart' ? 'True' : 'False'];
				return atom(
					`${this.support.call('StrPad')}(${[...head, ...args.map((_, i) => a(i))].join(', ')})`,
				);
			}
			case 'concat':
				return args.reduce<Out>((acc, x) => binaryOut('&', acc, this.x.sub.library.templatePart(x)), s);
			case 'toString':
			case 'valueOf':
				return s;
			case 'normalize': {
				const form = args[0];
				if (form?.type === 'StringLiteral' && !/^NF[CD]$/.test(form.value))
					return this.x.unsupported(
						e,
						`normalize('${form.value}') has no VBA form: use 'NFC' or 'NFD', which keep characters like ligatures`,
					);
				return atom(`${this.support.call('StrNormalize')}(${str}${has(0) ? `, ${a(0)}` : ''})`);
			}
			case 'localeCompare':
				return this.compared(e, str, a(0));
			default:
				return null;
		}
	}

	/** `a.localeCompare(b, locale, options)`. */
	private compared(e: B.CallExpression, s: string, t: string): Out {
		const constants = new ConstantArguments(this.x);
		const locale = constants.locale(e.arguments[1]);
		const options = constants.options(e.arguments[2]);
		const how = locale === null || !options ? null : collation(locale, options);
		if (!how)
			return this.x.unsupported(
				e,
				'localeCompare needs a constant locale and constant options, of sensitivity, numeric and caseFirst',
			);
		if (how.isOwn)
			this.x.ctx.substituteOnce(
				e,
				`The locale '${locale}' has an order of its own for some letters: here they stand where most languages have them`,
			);
		const given = [
			...(how.level === 3 ? [] : [`level:=${how.level}`]),
			...(how.numbers ? ['numbers:=True'] : []),
			...(how.capitalsFirst ? ['capitalsFirst:=True'] : []),
		];
		return atom(`${this.support.call('LocaleCompare')}(${[s, t, ...given].join(', ')})`);
	}

	/** The static Unicode string constructors. */
	staticCall(name: string, args: readonly B.Expression[]): Out | null {
		if (name === 'fromCharCode') {
			if (args.length === 0) return stringOut('');
			if (
				args.every(
					(a) =>
						a.type === 'NumericLiteral' &&
						Number.isInteger(a.value) &&
						a.value >= 0 &&
						a.value <= 0xffff,
				)
			)
				return args
					.map((a) => atom(`ChrW(${this.x.text(a)})`))
					.reduce((acc, c) => binaryOut('&', acc, c));
		}
		const helper =
			name === 'fromCharCode'
				? 'StrFromCharCodes'
				: name === 'fromCodePoint'
					? 'StrFromCodePoints'
					: null;
		if (!helper) return null;
		// Both look inside arrays, so a spread array is passed whole.
		this.x.sub.spread.flatten(args);
		return atom(`${this.support.call(helper)}(${this.x.calls.args(args, undefined, true)})`);
	}

	/** Whether a quoted VBA string literal is the empty string. */
	static isEmptyLiteral(text: string): boolean {
		return text === stringOut('').text;
	}

	/** Wraps text for use as a call's receiver. */
	static receiver(o: Out): string {
		return wrap(o, PREC.atom);
	}
}
