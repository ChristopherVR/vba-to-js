export enum TokenKind {
	Number,
	Name,
	Op,
	End,
}
export interface Token {
	kind: TokenKind;
	text: string;
	at: number;
}
export class LexError extends SyntaxError {
	override name = 'LexError';
}
export class Lexer implements Iterable<Token> {
	private static readonly rules: readonly [TokenKind, RegExp][] = [
		[TokenKind.Number, /^\d+(?:\.\d+)?/],
		[TokenKind.Name, /^[a-z]\w*/i],
		[TokenKind.Op, /^(?:<=|>=|[-+*\/%^(),<>])/],
	];
	constructor(private readonly src: string) {}
	*[Symbol.iterator](): Iterator<Token> {
		let at = 0;
		outer: while (at < this.src.length) {
			const rest = this.src.slice(at);
			const space = /^\s+/.exec(rest);
			if (space) {
				at += space[0].length;
				continue;
			}
			for (const [kind, re] of Lexer.rules) {
				const m = re.exec(rest);
				if (m) {
					yield { kind, text: m[0], at };
					at += m[0].length;
					continue outer;
				}
			}
			throw new LexError(`unexpected ${JSON.stringify(rest[0])} at ${at}`);
		}
		yield { kind: TokenKind.End, text: '', at };
	}
}
