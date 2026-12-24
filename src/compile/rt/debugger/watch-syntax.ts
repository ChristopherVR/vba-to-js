// Reads what a standalone module's debugger can work out: names, members, elements, literals and
// operators. It makes a small tree that `plain-watch.ts` walks; nothing here becomes JavaScript.
import type { Value } from 'vba-interpreter/runtime';

export type WatchNode =
	| { readonly kind: 'literal'; readonly value: Value }
	| { readonly kind: 'name'; readonly name: string }
	| { readonly kind: 'member'; readonly object: WatchNode; readonly name: string }
	| { readonly kind: 'index'; readonly target: WatchNode; readonly args: readonly WatchNode[] }
	| { readonly kind: 'unary'; readonly operator: '-' | '+' | 'not'; readonly operand: WatchNode }
	| {
			readonly kind: 'binary';
			readonly operator: string;
			readonly left: WatchNode;
			readonly right: WatchNode;
	  };

/** Why a text cannot be read: the message the debugger shows. */
export class WatchRefusal extends Error {}

export const refuse = (what: string): never => {
	throw new WatchRefusal(`A standalone module cannot evaluate ${what}`);
};

const MAX_LENGTH = 1024;
const MAX_DEPTH = 64;
const TOKEN =
	/[ \t]*(?:([\p{L}][\p{L}\p{N}_]*)|(\d+(?:\.\d*)?(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?)|"((?:[^"]|"")*)"|(<=|>=|<>|[-+*/\\^&=<>().,]))/uy;

interface Token {
	readonly kind: 'name' | 'number' | 'text' | 'sign';
	/** Names and signs in lower case. */
	readonly text: string;
	readonly raw: string;
	/** Directly behind the token before it. */
	readonly joined: boolean;
}

function tokensOf(text: string): Token[] {
	if (text.length > MAX_LENGTH) refuse('a text this long');
	const out: Token[] = [];
	TOKEN.lastIndex = 0;
	const end = text.trimEnd().length;
	while (TOKEN.lastIndex < end) {
		const from = TOKEN.lastIndex;
		const m = TOKEN.exec(text);
		if (!m) return refuse(`\`${text.slice(from).trim().slice(0, 40)}\``);
		const [whole, name, number, string, sign] = m;
		const joined = !/^[ \t]/.test(whole) && from > 0;
		const last = out.at(-1);
		// `5&`, `n%`, `2x`: a type suffix or something that is no expression.
		if (joined && (last?.kind === 'number' || last?.kind === 'name') && sign === '&')
			refuse('a type suffix');
		if (joined && last?.kind === 'number' && (name || number)) refuse(`\`${last.raw}${whole}\``);
		if (name !== undefined) out.push({ kind: 'name', text: name.toLowerCase(), raw: name, joined });
		else if (number !== undefined) out.push({ kind: 'number', text: number, raw: number, joined });
		else if (string !== undefined)
			out.push({ kind: 'text', text: string.replaceAll('""', '"'), raw: string, joined });
		else out.push({ kind: 'sign', text: sign as string, raw: sign as string, joined });
	}
	return out;
}

/** Binary operators from the loosest to the tightest; unary `Not` and `-` have their own level. */
const LEVELS: readonly (readonly string[])[] = [
	['imp'],
	['eqv'],
	['xor'],
	['or'],
	['and'],
	['not'],
	['=', '<>', '<', '>', '<=', '>=', 'is', 'like'],
	['&'],
	['+', '-'],
	['mod'],
	['\\'],
	['*', '/'],
	['negate'],
	['^'],
];
const NOT = LEVELS.findIndex(([x]) => x === 'not');
const NEGATE = LEVELS.findIndex(([x]) => x === 'negate');
const WORDS: ReadonlySet<string> = new Set([
	...LEVELS.flat().filter((w) => /^[a-z]/.test(w)),
	...'new typeof addressof byval byref to set let call'.split(' '),
]);

const CONSTANTS: Readonly<Record<string, Value>> = {
	true: { vt: 11, v: true },
	false: { vt: 11, v: false },
	nothing: { vt: 9, v: null },
	empty: { vt: 0 },
	null: { vt: 1 },
};

/** A decimal literal: Integer, Long or Double, by its size. */
function numberOf(text: string): Value {
	const v = Number(text);
	if (!Number.isFinite(v)) return refuse('this number');
	if (!/^\d+$/.test(text) || v > 2_147_483_647) return { vt: 5, v };
	return v > 32_767 ? { vt: 3, v } : { vt: 2, v };
}

export class WatchParser {
	private readonly tokens: readonly Token[];
	private at = 0;
	private depth = 0;

	constructor(text: string) {
		this.tokens = tokensOf(text);
		if (this.tokens.length === 0) refuse('an empty text');
	}

	/** The whole text as an expression. */
	expression(): WatchNode {
		const out = this.level(0);
		const rest = this.tokens[this.at];
		return rest ? refuse(`\`${rest.raw}\` here`) : out;
	}

	/** The whole text as `[Let|Set] name = expression`. */
	assignment(): { readonly set: boolean; readonly name: string; readonly value: WatchNode } {
		const set = this.take('set');
		if (!set) this.take('let');
		const target = this.tokens[this.at++];
		if (target?.kind !== 'name' || WORDS.has(target.text) || !this.take('='))
			return refuse('an assignment to anything but a variable of the procedure');
		return { set, name: target.text, value: this.expression() };
	}

	private take(text: string): boolean {
		const next = this.tokens[this.at];
		if (next?.text !== text || (next.kind !== 'sign' && next.kind !== 'name')) return false;
		this.at++;
		return true;
	}

	private level(n: number): WatchNode {
		if (++this.depth > MAX_DEPTH * LEVELS.length) refuse('an expression this deep');
		try {
			if (n === LEVELS.length) return this.postfix();
			if (n === NOT) {
				if (this.take('not')) return { kind: 'unary', operator: 'not', operand: this.level(n) };
				return this.level(n + 1);
			}
			if (n === NEGATE) return this.signed(n);
			const operators = LEVELS[n] as readonly string[];
			let left = this.level(n + 1);
			for (;;) {
				const operator = operators.find((x) => this.take(x));
				if (operator === undefined) return left;
				// The exponent takes a sign of its own: `2 ^ -1`.
				const right = operator === '^' ? this.exponent(n) : this.level(n + 1);
				left = { kind: 'binary', operator, left, right };
			}
		} finally {
			this.depth--;
		}
	}

	private signed(n: number): WatchNode {
		for (const operator of ['-', '+'] as const)
			if (this.take(operator)) return { kind: 'unary', operator, operand: this.level(n) };
		return this.level(n + 1);
	}

	private exponent(n: number): WatchNode {
		for (const operator of ['-', '+'] as const)
			if (this.take(operator)) return { kind: 'unary', operator, operand: this.exponent(n) };
		return this.level(n + 1);
	}

	private postfix(): WatchNode {
		let node = this.primary();
		for (;;) {
			if (this.take('.')) {
				const name = this.tokens[this.at++];
				if (name?.kind !== 'name' || !name.joined) return refuse('this member');
				node = { kind: 'member', object: node, name: name.raw };
			} else if (this.take('(')) node = { kind: 'index', target: node, args: this.list() };
			else return node;
		}
	}

	private list(): WatchNode[] {
		const args: WatchNode[] = [];
		if (this.take(')')) return args;
		do args.push(this.level(0));
		while (this.take(','));
		return this.take(')') ? args : refuse('this list');
	}

	private primary(): WatchNode {
		const t = this.tokens[this.at++];
		if (!t) return refuse('an unfinished expression');
		if (t.kind === 'number') return { kind: 'literal', value: numberOf(t.text) };
		if (t.kind === 'text') return { kind: 'literal', value: { vt: 8, v: t.text } };
		if (t.kind === 'sign') {
			if (t.text !== '(') return refuse(`\`${t.raw}\` here`);
			const inner = this.level(0);
			return this.take(')') ? inner : refuse('this expression');
		}
		const value = Object.hasOwn(CONSTANTS, t.text) ? CONSTANTS[t.text] : undefined;
		if (value) return { kind: 'literal', value };
		return WORDS.has(t.text) ? refuse(`\`${t.raw}\` here`) : { kind: 'name', name: t.text };
	}
}
