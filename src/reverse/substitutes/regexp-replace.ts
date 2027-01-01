// `s.replace(r, ...)`, `s.replaceAll(r, ...)` and `s.split(r)` of a regular expression.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, PREC, stringOut, wrap, type Out } from '../syntax';
import type { PatternFacts } from '../types';
import type { RegularExpressions } from './regexp';
import { vbReplacement } from './regexp-pattern';

const isFunction = (e: B.Node | undefined): e is B.ArrowFunctionExpression | B.FunctionExpression =>
	e?.type === 'ArrowFunctionExpression' || e?.type === 'FunctionExpression';

/** Types what a replacement function is given: the match, its position, the whole text, the groups. */
function typeParameters(
	f: B.ArrowFunctionExpression | B.FunctionExpression,
	groups: readonly unknown[] | undefined,
): void {
	const type = (i: number, typeAnnotation: B.TSType): void => {
		const p = f.params[i];
		if (p?.type !== 'Identifier' || p.typeAnnotation) return;
		p.typeAnnotation = { type: 'TSTypeAnnotation', typeAnnotation } as B.TSTypeAnnotation;
	};
	type(0, { type: 'TSStringKeyword' } as B.TSType);
	if (!groups) return;
	type(groups.length + 1, { type: 'TSNumberKeyword' } as B.TSType);
	type(groups.length + 2, { type: 'TSStringKeyword' } as B.TSType);
	type(groups.length + 3, { type: 'TSTypeLiteral', members: [] } as unknown as B.TSType);
}

export class Replacements {
	constructor(
		private readonly x: ExpressionWriter,
		private readonly regexps: RegularExpressions,
	) {}

	private get support() {
		return this.x.ctx.generated.support;
	}

	isCallable(e: B.Node): boolean {
		return isFunction(e) || this.x.kindOf(e)?.callable === true;
	}

	/** `s.replace(r, by)`, with a text or a function; what is known of `r` when it is no plain text. */
	replace(s: string, r: string, by: B.Expression, regex: PatternFacts | undefined): Out {
		if (this.isCallable(by)) return this.withFunction(s, r, by, regex);
		return this.x.types.isUnknown(by)
			? this.withEither(s, r, by, regex)
			: this.withText(s, r, by, regex);
	}

	split(s: string, r: string, limit: B.Expression | undefined): Out {
		if (!limit) return this.regexps.run('split', s, r);
		if (this.regexps.own) return this.regexps.run('split', s, r, this.x.text(limit));
		if (limit.type !== 'NumericLiteral') return this.regexps.needOwn();
		const parts = this.regexps.run('split', s, r).text;
		return atom(`${this.support.call('ArraySlice')}(${parts}, 0, ${this.x.text(limit)})`);
	}

	private withText(s: string, r: string, by: B.Expression, regex: PatternFacts | undefined): Out {
		const text = this.x.text(by);
		if (this.regexps.own)
			return atom(`${this.support.call('PatternReplace')}(${s}, ${r}, ${text})`);
		const groups = regex?.groups;
		let given = text;
		if (by.type === 'StringLiteral') {
			const template = vbReplacement(by.value, groups);
			if (template === null) return this.regexps.needOwn();
			given = stringOut(template).text;
		} else if (groups?.some((g) => g !== null)) return this.regexps.needOwn();
		else given = `${this.support.call('RegExpTemplate')}(${text})`;
		return atom(`${wrap(atom(r), PREC.atom)}.Replace(${s}, ${given})`);
	}

	/** A value that is a text or a function, which only shows when it runs. */
	private withEither(s: string, r: string, by: B.Expression, regex: PatternFacts | undefined): Out {
		const { own } = this.regexps;
		if (!own && regex?.groups?.some((g) => g !== null)) return this.regexps.needOwn();
		this.support.appliesAll = true;
		const name = own ? 'PatternReplaceAny' : 'StrReplaceAny';
		return atom(`${this.support.call(name)}(${s}, ${r}, ${this.x.text(by)})`);
	}

	private withFunction(
		s: string,
		r: string,
		by: B.Expression,
		regex: PatternFacts | undefined,
	): Out {
		let count = 1;
		if (isFunction(by)) {
			count = by.params.length;
			if (count > 6 || by.params.at(-1)?.type === 'RestElement')
				return this.x.unsupported(
					by,
					'This replacement function takes more arguments than its VBA form passes: name up to six parameters',
				);
			if (
				!this.regexps.own &&
				regex?.groups?.some((g) => g !== null) &&
				count > regex.groups.length + 3
			)
				return this.regexps.needOwn();
			typeParameters(by, regex?.groups ?? (regex ? undefined : []));
		} else {
			const known = by.type === 'Identifier' && this.x.sub.lambdas.moduleCallee(by);
			// Nothing says how many a function takes that is only known when it runs.
			if (!known) this.support.appliesAll = true;
			count = known ? known.params : -1;
		}
		return this.regexps.run('replaceWith', s, r, this.x.text(by), String(Math.min(count, 6)));
	}
}
