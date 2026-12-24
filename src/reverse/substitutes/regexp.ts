// Regular expressions as VBScript.RegExp objects: a literal and `new RegExp`, `test` and `exec`, and
// the string methods that take one. A match is an array (the text, then each group); the position of
// a match and `lastIndex` have no form there.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, PREC, stringOut, wrap, type Out } from '../syntax';
import { listType, matchType, regexType, typeNamed, type VbaType } from '../types';
import { vbPattern } from './regexp-pattern';

const STRING_METHODS: ReadonlySet<string> = new Set([
	...['match', 'matchAll', 'search', 'replace', 'replaceAll', 'split'],
]);

const PROPERTIES: Readonly<Record<string, string>> = {
	source: 'Pattern',
	global: 'Global',
	ignoreCase: 'IgnoreCase',
	multiline: 'Multiline',
};

const isFunction = (e: B.Node | undefined): e is B.ArrowFunctionExpression | B.FunctionExpression =>
	e?.type === 'ArrowFunctionExpression' || e?.type === 'FunctionExpression';

/** Types what a replacement function is given: the match, its position and the whole text. */
function typeParameters(
	f: B.ArrowFunctionExpression | B.FunctionExpression,
	groups: readonly unknown[] | undefined,
): void {
	const type = (i: number, name: 'TSStringKeyword' | 'TSNumberKeyword'): void => {
		const p = f.params[i];
		if (p?.type !== 'Identifier' || p.typeAnnotation) return;
		const typeAnnotation = { type: name } as B.TSType;
		p.typeAnnotation = { type: 'TSTypeAnnotation', typeAnnotation } as B.TSTypeAnnotation;
	};
	type(0, 'TSStringKeyword');
	if (!groups) return;
	type(groups.length + 1, 'TSNumberKeyword');
	type(groups.length + 2, 'TSStringKeyword');
}

export class RegularExpressions {
	constructor(private readonly x: ExpressionWriter) {}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** `/a+/g` or `new RegExp('a+', 'g')`: its pattern and flags, when they are written out. */
	private static source(e: B.Node): { pattern: string; flags: string } | null {
		if (e.type === 'RegExpLiteral') return { pattern: e.pattern, flags: e.flags };
		if (e.type !== 'NewExpression' && e.type !== 'CallExpression') return null;
		const [pattern, flags] = e.arguments;
		if (pattern?.type === 'RegExpLiteral' && !flags) return pattern;
		if (pattern?.type !== 'StringLiteral' || (flags && flags.type !== 'StringLiteral')) return null;
		return { pattern: pattern.value, flags: flags?.value ?? '' };
	}

	/** The type of a regular expression, which knows its flags and groups. */
	static typeOf(e: B.Node): VbaType {
		const source = RegularExpressions.source(e);
		const p = source ? vbPattern(source.pattern, source.flags) : '';
		return typeof p === 'string' ? regexType() : regexType({ flags: p.flags, groups: p.groups });
	}

	/** The object of a literal or a `new RegExp`. */
	create(e: B.RegExpLiteral | B.NewExpression): Out {
		this.x.ctx.substituteOnce(e, 'A regular expression is a VBScript.RegExp object (Windows only)');
		const make = this.support.call('NewRegExp');
		const source = RegularExpressions.source(e);
		if (source) {
			const p = vbPattern(source.pattern, source.flags);
			if (typeof p === 'string')
				return this.x.unsupported(
					e,
					`VBScript.RegExp has no form for ${p}: write the pattern without it, or test the text with InStr and Mid$`,
				);
			const flags = p.flags ? `, ${stringOut(p.flags).text}` : '';
			return atom(`${make}(${stringOut(p.pattern).text}${flags})`);
		}
		return atom(`${make}(${this.x.calls.args(e.type === 'NewExpression' ? e.arguments : [])})`);
	}

	/** A property of a regular expression or of a match, or null. */
	member(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		const named = this.group(e);
		if (named) return named;
		const t = this.x.kindOf(e.object);
		if (e.computed || e.property.type !== 'Identifier') return null;
		const { name } = e.property;
		if (t?.match && ['index', 'input', 'groups', 'indices'].includes(name))
			return this.x.unsupported(
				e,
				`${name} of a match has no VBA form here: a match is an array of its text and groups, and s.search(r) gives where it starts`,
			);
		if (!t?.regex) return null;
		const property = PROPERTIES[name];
		if (property) return atom(`${wrap(this.x.write(e.object), PREC.atom)}.${property}`);
		return this.x.unsupported(
			e,
			`${name} of a regular expression has no VBA form: s.matchAll(r) gives every match`,
		);
	}

	/** `m.groups.year` of a pattern whose groups are known: the element of that number. */
	private group(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		let at: B.Node = e.object;
		while (at.type === 'TSNonNullExpression' || at.type === 'ParenthesizedExpression')
			at = at.expression;
		if (at.type !== 'MemberExpression' && at.type !== 'OptionalMemberExpression') return null;
		if (at.computed || at.property.type !== 'Identifier' || at.property.name !== 'groups')
			return null;
		const groups = this.x.kindOf(at.object)?.match?.groups;
		const name = e.property.type === 'StringLiteral' ? e.property.value : null;
		const wanted = !e.computed && e.property.type === 'Identifier' ? e.property.name : name;
		const place = groups?.indexOf(wanted) ?? -1;
		if (wanted === null || place < 0) return null;
		return atom(`${wrap(this.x.write(at.object), PREC.atom)}(${place + 1})`);
	}

	/** `r.test(s)`, `r.exec(s)`, `s.match(r)`, `s.replace(r, ...)`, or null. */
	call(e: B.CallExpression): Out | null {
		const { callee } = e;
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (callee.property.type !== 'Identifier') return null;
		const { name } = callee.property;
		const args = e.arguments as B.Expression[];
		const own = this.x.kindOf(callee.object);
		if (own?.regex) return this.ownMethod(e, name, own.regex, callee.object, args[0]);
		const [first, second] = args;
		if (!first || !STRING_METHODS.has(name) || !this.isText(callee.object)) return null;
		const regex = this.x.kindOf(first)?.regex;
		const callback = name.startsWith('replace') && second !== undefined && this.isCallable(second);
		if (!regex && !callback && !['match', 'matchAll', 'search'].includes(name)) return null;
		const s = this.x.text(callee.object as B.Expression);
		const r = regex ? this.x.text(first) : this.plain(first, name);
		switch (name) {
			case 'match':
				return atom(`${this.support.call('StrMatch')}(${s}, ${r})`);
			case 'matchAll':
				return atom(`${this.support.call('StrMatchAll')}(${s}, ${r})`);
			case 'search':
				return atom(`${this.support.call('StrSearch')}(${s}, ${r})`);
			case 'split':
				if (second)
					return this.x.unsupported(
						e,
						'split by a regular expression takes no limit here: use slice',
					);
				return atom(`${this.support.call('StrSplitBy')}(${s}, ${r})`);
			default:
				if (!second) return null;
				if (callback) {
					const count = isFunction(second) ? second.params.length : 1;
					if (isFunction(second) && (count > 6 || second.params.at(-1)?.type === 'RestElement'))
						return this.x.unsupported(
							second,
							'This replacement function takes more arguments than its VBA form passes: name up to six parameters',
						);
					if (isFunction(second)) typeParameters(second, this.x.kindOf(first)?.regex?.groups);
					return atom(
						`${this.support.call('StrReplaceWith')}(${s}, ${r}, ${this.x.text(second)}, ${count})`,
					);
				}
				return atom(`${wrap(atom(r), PREC.atom)}.Replace(${s}, ${this.x.text(second)})`);
		}
	}

	private ownMethod(
		e: B.CallExpression,
		name: string,
		regex: NonNullable<VbaType['regex']>,
		object: B.Node,
		text: B.Expression | undefined,
	): Out | null {
		if (!text) return null;
		const r = wrap(this.x.write(object), PREC.atom);
		const global = regex.flags?.includes('g') === true;
		if (name === 'test') {
			if (global)
				this.x.ctx.substitute(
					e,
					'test of a global expression looks from the start each time (TypeScript goes on after the last match)',
				);
			return atom(`${r}.Test(${this.x.text(text)})`);
		}
		if (name !== 'exec')
			return this.x.unsupported(e, `${name} of a regular expression has no VBA form`);
		if (global)
			return this.x.unsupported(
				e,
				'exec of a global expression, which goes on after the last match, has no VBA form: use for (const m of s.matchAll(r))',
			);
		return atom(`${this.support.call('RegExpExec')}(${r}, ${this.x.text(text)})`);
	}

	/** Text given where a pattern can be: `match` reads it as one, `replace` as itself. */
	private plain(e: B.Expression, name: string): string {
		const make = this.support.call('NewRegExp');
		if (!name.startsWith('replace'))
			return `${make}(${this.x.text(e)}, "${name === 'matchAll' ? 'g' : ''}")`;
		const flags = name === 'replaceAll' ? ', "g"' : '';
		return `${make}(${this.support.call('RegExpEscape')}(${this.x.text(e)})${flags})`;
	}

	private isText(e: B.Node): boolean {
		const t = this.x.kindOf(e);
		return !t || this.x.isString(e) || (t.name === 'Variant' && !t.array && !t.list && !t.big);
	}

	private isCallable(e: B.Node): boolean {
		return isFunction(e) || this.x.kindOf(e)?.callable === true;
	}

	resultType(e: B.CallExpression): VbaType | null {
		const { callee } = e;
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (callee.property.type !== 'Identifier') return null;
		const { name } = callee.property;
		const own = this.x.kindOf(callee.object)?.regex;
		if (own)
			return name === 'test' ? typeNamed('Boolean') : name === 'exec' ? matchType(own) : null;
		const [first] = e.arguments;
		if (!first || !STRING_METHODS.has(name) || !this.isText(callee.object)) return null;
		const regex = this.x.kindOf(first)?.regex;
		if (name === 'search') return typeNamed('Long');
		if (name === 'matchAll') return listType(matchType(regex ?? {}));
		if (name === 'match')
			return regex?.flags?.includes('g') ? listType(typeNamed('String')) : matchType(regex ?? {});
		if (!regex) return null;
		return name === 'split' ? listType(typeNamed('String')) : typeNamed('String');
	}
}
