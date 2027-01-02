// Regular expressions: a literal and `new RegExp`, `test`, `exec`, `lastIndex` and the string methods
// that take one. A program's are VBScript.RegExp objects, or the support module's own where one of
// them does what that object cannot (desugar/regexps.ts decides, for all of the program). A match
// is an array of its text and groups, or a Dictionary where the program reads its position.
import type * as B from '@babel/types';
import { writtenPattern } from '../desugar/regexps';
import type { ExpressionWriter } from '../expressions';
import type { SupportLibrary } from '../support';
import { atom, binaryOut, PREC, stringOut, unaryOut, wrap, type Out } from '../syntax';
import {
	dictType,
	listType,
	matchType,
	MISSING_STRING,
	regexType,
	typeNamed,
	type PatternFacts,
	type VbaType,
} from '../types';
import { asciiPattern, matcherPattern, patternOf } from './regexp-pattern';
import { Replacements } from './regexp-replace';
import { sameName } from './regexp-syntax';
import { rangesProcedure } from './regexp-unicode';

const STRING_METHODS: ReadonlySet<string> = new Set([
	...['match', 'matchAll', 'search', 'replace', 'replaceAll', 'split'],
]);

/** Properties of a VBScript.RegExp. */
const PROPERTIES: Readonly<Record<string, string>> = {
	global: 'Global',
	ignoreCase: 'IgnoreCase',
	multiline: 'Multiline',
};

/** The flag behind each property of a regular expression. */
const FLAGS: Readonly<Record<string, string>> = {
	global: 'g',
	ignoreCase: 'i',
	multiline: 'm',
	sticky: 'y',
	unicode: 'u',
	unicodeSets: 'v',
	dotAll: 's',
	hasIndices: 'd',
};

/** The procedures for each kind of regular expression. */
const VBSCRIPT = {
	make: 'NewRegExp',
	either: 'RegExpOf',
	exec: 'RegExpExec',
	match: 'StrMatch',
	matchAll: 'StrMatchAll',
	search: 'StrSearch',
	split: 'StrSplitBy',
	replaceWith: 'StrReplaceWith',
};
const PLACES = {
	...VBSCRIPT,
	exec: 'RegExpMatch',
	match: 'StrMatchPlace',
	matchAll: 'StrMatchPlaces',
};
const OWN = {
	make: 'NewPattern',
	either: 'PatternOf',
	exec: 'PatternExec',
	match: 'PatternMatchText',
	matchAll: 'PatternMatchAll',
	search: 'PatternSearch',
	split: 'PatternSplit',
	replaceWith: 'PatternReplaceWith',
};

/** The Unicode properties the patterns of each program use, with their characters. */
const properties = new WeakMap<SupportLibrary, Map<string, string>>();

const isMember = (e: B.Node): e is B.MemberExpression | B.OptionalMemberExpression =>
	e.type === 'MemberExpression' || e.type === 'OptionalMemberExpression';

const bare = (e: B.Node): B.Node =>
	e.type === 'TSNonNullExpression' || e.type === 'ParenthesizedExpression' ? bare(e.expression) : e;

/** The name a member access writes, `x.name` or `x['name']`. */
const nameOf = (e: B.MemberExpression | B.OptionalMemberExpression): string | null =>
	e.property.type === 'StringLiteral'
		? e.property.value
		: !e.computed && e.property.type === 'Identifier'
			? e.property.name
			: null;

/** What a regular expression is called. */
const PATTERN = /^(?:re|rx|rgx|regexp?|pattern|matcher)$|(?:Re|Rx|Regexp?|RegExp|Pattern)$|_re$/;

/** The name of what an expression reads: `re` for `rule.re` too. */
const nameIn = (e: B.Node): string =>
	e.type === 'Identifier'
		? e.name
		: e.type === 'MemberExpression' && !e.computed && e.property.type === 'Identifier'
			? e.property.name
			: '';

export class RegularExpressions {
	private readonly replacements: Replacements;

	constructor(private readonly x: ExpressionWriter) {
		this.replacements = new Replacements(x, this);
	}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** Whether regular expressions are the support module's own. */
	get own(): boolean {
		return this.x.ctx.program.regexps.own === true;
	}

	/** Whether a match is a Dictionary, with its position. */
	private get places(): boolean {
		return this.own || this.x.ctx.program.regexps.places === true;
	}

	private get procedures() {
		return this.own ? OWN : this.places ? PLACES : VBSCRIPT;
	}

	run(what: keyof typeof OWN, ...args: string[]): Out {
		return atom(`${this.support.call(this.procedures[what])}(${args.join(', ')})`);
	}

	/** Writes the program again with regular expressions of the support module's own. */
	needOwn(): Out {
		this.x.ctx.program.needsOwnRegexps = true;
		return atom('Empty');
	}

	/** The type of a regular expression, which knows its flags and groups. */
	static typeOf(e: B.Node): VbaType {
		const written = writtenPattern(e);
		const facts: PatternFacts = written?.flags == null ? {} : { flags: written.flags };
		if (written?.pattern == null) return regexType(facts);
		const p = patternOf(written.pattern, written.flags ?? '');
		return typeof p === 'string'
			? regexType(facts)
			: regexType({ ...facts, groups: p.groups, loose: p.loose });
	}

	/** The object of a literal or a `new RegExp`. */
	create(e: B.RegExpLiteral | B.NewExpression | B.CallExpression): Out {
		this.x.ctx.substituteOnce(
			e,
			this.own
				? 'A regular expression is an object of the support module, whose Pattern procedures match as TypeScript does (slower than VBScript.RegExp)'
				: 'A regular expression is a VBScript.RegExp object (Windows only)',
		);
		const { pattern, flags } = writtenPattern(e) ?? { pattern: null, flags: null };
		const args = e.type === 'RegExpLiteral' ? [] : (e.arguments as B.Expression[]);
		if (pattern === null || flags === null) return this.dynamic(args);
		const p = patternOf(pattern, flags);
		if (typeof p === 'string')
			return this.x.unsupported(e, `This regular expression is no valid one: ${p}`);
		if (!this.own) {
			if (p.beyond) return this.needOwn();
			return this.make(asciiPattern(p.pattern, false), p.flags);
		}
		let used = properties.get(this.support);
		if (!used) properties.set(this.support, (used = new Map()));
		const read = matcherPattern(pattern, flags, used);
		if (typeof read === 'string')
			return this.x.unsupported(
				e,
				`A regular expression with ${read} has no VBA form: write the pattern without it, or test the text with InStr and Mid$`,
			);
		if (used.size) {
			const ranges = used;
			this.support.provide('PatternRanges', () => rangesProcedure(ranges));
		}
		return this.make(asciiPattern(read.pattern, /[uv]/.test(flags)), flags);
	}

	private make(pattern: string, flags: string): Out {
		const text = stringOut(pattern).text;
		return flags ? this.run('make', text, stringOut(flags).text) : this.run('make', text);
	}

	/** `new RegExp(text, flags)`, or of another regular expression. */
	private dynamic([from, flags]: readonly B.Expression[]): Out {
		if (!from) return this.make('', '');
		if (!this.x.kindOf(from)?.regex)
			return this.run('make', ...[from, ...(flags ? [flags] : [])].map((a) => this.x.text(a)));
		if (!this.own) return this.needOwn();
		const r = this.object(from);
		return this.run('make', `${r}("source")`, flags ? this.x.text(flags) : `${r}("flags")`);
	}

	private object(e: B.Node): string {
		return wrap(this.x.write(e), PREC.atom);
	}

	/**
	 * What is known of the regular expression that a member is read from. A value of no known type
	 * (a field of a record) is one where the member is one only they have.
	 */
	regexOf(e: B.MemberExpression | B.OptionalMemberExpression): PatternFacts | null {
		const t = this.x.kindOf(e.object);
		if (t && (t.regex || t.name !== 'Variant' || t.array || t.list || t.big || t.match || t.json))
			return t.regex ?? null;
		const name = nameOf(e);
		const { program, handwritten } = this.x.ctx;
		if (!handwritten || !program.regexps.used || e.object.type === 'ThisExpression') return null;
		if (!name || !['exec', 'test', 'lastIndex'].includes(name)) return null;
		for (const c of program.classes.values()) if (c.members.has(name.toLowerCase())) return null;
		// (`rule.test(v)` where the program has `{ test, text }`: what it is called tells them apart.)
		if (program.keys.isWritten(name) && !PATTERN.test(nameIn(e.object))) return null;
		return {};
	}

	/** A property of a regular expression or of a match, or null. */
	member(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		const named = this.group(e);
		if (named) return named;
		const t = this.x.kindOf(e.object);
		const name = nameOf(e);
		if (t?.match) return this.matchMember(e, t.match, name);
		const regex = this.regexOf(e);
		if (!regex || name === null) return null;
		// (`rule.test` of an object that holds something of that name.)
		if (!t?.regex && name !== 'lastIndex') return null;
		if (this.own) {
			const r = this.object(e.object);
			if (['source', 'flags', 'lastIndex'].includes(name)) return atom(`${r}("${name}")`);
			const flag = FLAGS[name];
			if (flag) return { text: `InStr(${r}("flags"), "${flag}") > 0`, prec: PREC.compare };
			return this.x.unsupported(e, `${name} of a regular expression has no VBA form`);
		}
		if (name === 'source') {
			// The names of the groups are not in what VBScript.RegExp is given.
			if (regex.groups?.some((g) => g !== null)) return this.needOwn();
			return atom(`${this.support.call('RegExpSource')}(${this.x.text(e.object)})`);
		}
		const property = PROPERTIES[name];
		return property ? atom(`${this.object(e.object)}.${property}`) : this.needOwn();
	}

	private matchMember(
		e: B.MemberExpression | B.OptionalMemberExpression,
		match: PatternFacts,
		name: string | null,
	): Out | null {
		if (!match.place) return name === 'groups' ? this.needOwn() : null;
		if (name === 'length' && !this.isOne(match))
			return atom(`${this.support.call('MatchLength')}(${this.x.text(e.object)})`);
		if (name !== null && ['length', 'index', 'input'].includes(name))
			return atom(`${this.object(e.object)}("${name}")`);
		if (name === 'groups' || name === 'indices')
			return this.own ? atom(`${this.object(e.object)}("${name}")`) : this.needOwn();
		return null;
	}

	/** Whether a match is one match for certain, not all of a global expression's. */
	private isOne({ flags }: PatternFacts): boolean {
		return flags !== undefined && !flags.includes('g');
	}

	/** `m.groups.year` of a pattern whose groups are known: the element of that number. */
	private group(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		const at = bare(e.object);
		if (!isMember(at) || nameOf(at) !== 'groups') return null;
		const wanted = nameOf(e);
		const groups = this.x.kindOf(at.object)?.match?.groups ?? [];
		const place = wanted === null || sameName(groups) ? -1 : groups.indexOf(wanted);
		return place < 0 ? null : atom(`${this.object(at.object)}(${place + 1})`);
	}

	/** Whether an expression is text that TypeScript may have as undefined. */
	mayBeMissing(e: B.Node): boolean {
		const at = bare(e);
		return (
			/^Optional(?:Call|Member)Expression$/.test(at.type) || this.x.kindOf(at)?.missing === true
		);
	}

	/** `m[1] + 'x'` and `m[1] === s`, where the group may have matched nothing; else null. */
	binary(e: B.BinaryExpression): Out | null {
		const left = e.left as B.Expression;
		if (!this.mayBeMissing(left) && !this.mayBeMissing(e.right)) return null;
		if (e.operator === '+') {
			if (!this.x.isString(left) && !this.x.isString(e.right)) return null;
			const text = (n: B.Expression): Out => this.x.sub.library.text(n);
			return binaryOut('&', text(left), text(e.right));
		}
		if (!/^[!=]==?$/.test(e.operator)) return null;
		// Only "", 0 and False are equal to Empty in VBA.
		if ([left, e.right].some((n) => 'value' in n && typeof n.value !== 'object' && n.value))
			return null;
		const same = `${this.support.call('SameValue')}(${this.x.text(left)}, ${this.x.text(e.right)})`;
		return e.operator.startsWith('!') ? unaryOut('Not', atom(same)) : atom(same);
	}

	/** Whether a part of a match is there for certain: the text, or a group every match has. */
	private isThere({ groups, loose }: PatternFacts, at: B.Node): boolean {
		if (at.type !== 'NumericLiteral') return false;
		if (at.value === 0) return true;
		return !!groups && !!loose && at.value <= groups.length && !loose.includes(at.value);
	}

	/** The type of a part of a match that has its position. */
	partType(e: B.MemberExpression | B.OptionalMemberExpression): VbaType | null {
		const match = this.x.kindOf(e.object)?.match;
		switch (nameOf(e)) {
			case 'index':
			case 'length':
				return typeNamed('Long');
			case 'input':
				return typeNamed('String');
			case 'groups':
				return dictType('record');
			case 'indices':
				return listType(listType(typeNamed('Long')));
			default:
				if (!e.computed) return null;
				return match && this.isThere(match, e.property) ? typeNamed('String') : MISSING_STRING;
		}
	}

	propertyType(e: B.MemberExpression | B.OptionalMemberExpression): VbaType | null {
		const name = nameOf(e) ?? '';
		if (name === 'source' || name === 'flags') return typeNamed('String');
		if (name === 'lastIndex') return typeNamed('Double');
		return name in FLAGS ? typeNamed('Boolean') : null;
	}

	/** A match that is a Dictionary as the array it is in TypeScript, for what walks it; else null. */
	items(e: B.Node): string | null {
		if (!this.x.kindOf(e)?.match?.place) return null;
		return `${this.support.call('MatchItems')}(${this.x.text(e as B.Expression)})`;
	}

	/** A regular expression as text. */
	text(o: Out): Out {
		if (!this.own) return this.needOwn();
		return atom(`${this.support.call('PatternText')}(${o.text})`);
	}

	/** `v instanceof RegExp`. */
	isRegExp(v: Out): Out {
		if (!this.own) return { text: `TypeName(${v.text}) = "RegExp"`, prec: PREC.compare };
		return atom(`${this.support.call('IsPattern')}(${v.text})`);
	}

	/** An array method of a match that is a Dictionary, as the call on its items; else null. */
	private onItems(e: B.CallExpression): B.CallExpression | null {
		const { callee } = e;
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		const items = this.items(callee.object);
		if (!items) return null;
		const object = this.x.alias(items, listType(MISSING_STRING));
		return { ...e, callee: { ...callee, object } };
	}

	callStatement(e: B.CallExpression): string[] | null {
		const on = this.onItems(e);
		return on && this.x.sub.callStatement(on);
	}

	/** `r.test(s)`, `r.exec(s)`, `s.match(r)`, `s.replace(r, ...)`, or null. */
	call(e: B.CallExpression): Out | null {
		const { callee } = e;
		if (callee.type === 'Identifier' && callee.name === 'RegExp' && this.x.ctx.handwritten)
			return this.x.proc.lookup('RegExp') ? null : this.create(e);
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (callee.property.type !== 'Identifier') return null;
		const { name } = callee.property;
		const args = e.arguments as B.Expression[];
		if (this.regexOf(callee)) return this.ownMethod(e, name, callee.object, args[0]);
		const on = this.onItems(e);
		if (on) return this.x.sub.call(on);
		const [first, second] = args;
		if (!first || !STRING_METHODS.has(name) || !this.isText(callee.object)) return null;
		const regex = this.x.kindOf(first)?.regex;
		const callback =
			name.startsWith('replace') && second !== undefined && this.replacements.isCallable(second);
		const isOpen = !regex && this.mayBePattern(first);
		const reads = ['match', 'matchAll', 'search'].includes(name);
		if (!regex && !callback && !isOpen && !reads) return null;
		const s = this.x.text(callee.object as B.Expression);
		const flags = name === 'matchAll' || name === 'replaceAll' ? 'g' : '';
		const r = regex
			? this.x.text(first)
			: isOpen
				? this.run('either', this.x.text(first), stringOut(flags).text, reads ? 'True' : 'False')
						.text
				: this.plain(first, name);
		switch (name) {
			case 'match':
			case 'matchAll':
			case 'search':
				return this.run(name, s, r);
			case 'split':
				return this.replacements.split(s, r, second);
			default:
				if (!second) return null;
				return this.replacements.replace(s, r, second, regex ?? (isOpen ? {} : undefined));
		}
	}

	/** Whether a value of which nothing says the type may be a regular expression: `rule.re`. */
	private mayBePattern(e: B.Expression): boolean {
		return this.x.types.isUnknown(e) && this.x.ctx.program.nullNames.mayBe(e);
	}

	private ownMethod(
		e: B.CallExpression,
		name: string,
		object: B.Node,
		given: B.Expression | undefined,
	): Out | null {
		if (name === 'toString') return this.text(this.x.write(object));
		if (!given) return null;
		// (`/x/.test(null)` looks at "null".)
		const isOpen = this.x.types.isUnknown(given) || this.x.kindOf(given)?.nul === true;
		const text =
			isOpen && this.x.ctx.program.nullNames.mayBe(given)
				? this.x.sub.library.text(given).text
				: this.x.text(given);
		if (name === 'exec') return this.run('exec', this.x.text(object as B.Expression), text);
		if (name !== 'test')
			return this.x.unsupported(e, `${name} of a regular expression has no VBA form`);
		if (this.own)
			return atom(
				`${this.support.call('PatternTest')}(${this.x.text(object as B.Expression)}, ${text})`,
			);
		return atom(`${this.object(object)}.Test(${text})`);
	}

	/** Text given where a pattern can be: `match` reads it as one, `replace` as itself. */
	private plain(e: B.Expression, name: string): string {
		if (!name.startsWith('replace'))
			return this.run('make', this.x.text(e), name === 'matchAll' ? '"g"' : '""').text;
		const escaped = `${this.support.call('RegExpEscape')}(${this.x.text(e)})`;
		return name === 'replaceAll'
			? this.run('make', escaped, '"g"').text
			: this.run('make', escaped).text;
	}

	private isText(e: B.Node): boolean {
		const t = this.x.kindOf(e);
		return !t || this.x.isString(e) || (t.name === 'Variant' && !t.array && !t.list && !t.big);
	}

	resultType(e: B.CallExpression): VbaType | null {
		const { callee } = e;
		if (callee.type === 'Identifier' && callee.name === 'RegExp' && this.x.ctx.handwritten)
			return this.x.proc.lookup('RegExp') ? null : RegularExpressions.typeOf(e);
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (callee.property.type !== 'Identifier') return null;
		const { name } = callee.property;
		const own = this.regexOf(callee);
		if (own) {
			if (name === 'test') return typeNamed('Boolean');
			// `exec` gives one match, whatever the flags.
			if (name === 'exec')
				return matchType({ ...own, flags: own.flags?.replace('g', '') ?? '' }, this.places);
			return name === 'toString' ? typeNamed('String') : null;
		}
		if (this.x.kindOf(callee.object)?.match?.place) {
			const on = this.onItems(e);
			return on && this.x.sub.resultType(on);
		}
		const [first] = e.arguments;
		if (!first || !STRING_METHODS.has(name) || !this.isText(callee.object)) return null;
		const regex = this.x.kindOf(first)?.regex;
		if (name === 'search') return typeNamed('Long');
		if (name === 'matchAll')
			return listType(
				matchType({ ...regex, flags: regex?.flags?.replace('g', '') ?? '' }, this.places),
			);
		if (name === 'match')
			return regex?.flags?.includes('g')
				? listType(typeNamed('String'))
				: matchType(regex ?? (this.x.isString(first) ? { flags: '' } : {}), this.places);
		if (!regex) return null;
		if (name !== 'split') return typeNamed('String');
		return listType(regex.groups?.length === 0 ? typeNamed('String') : MISSING_STRING);
	}
}
