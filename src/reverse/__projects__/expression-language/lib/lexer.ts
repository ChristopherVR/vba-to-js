export const enum Kind {
	Num,
	Id,
	Op,
	Str,
	End,
}
export interface Token {
	kind: Kind;
	text: string;
	at: number;
}
const RULES: [RegExp, Kind | null][] = [
	[/^\s+/, null],
	[/^\d+(?:\.\d+)?/, Kind.Num],
	[/^[A-Za-z_]\w*/, Kind.Id],
	[/^'(?:[^'\\]|\\.)*'/, Kind.Str],
	[/^(?:[<>=!]=|&&|\|\||[-+*/%()<>?:,])/, Kind.Op],
];
export function* lex(src: string): Generator<Token> {
	let at = 0;
	outer: while (at < src.length) {
		const rest = src.slice(at);
		for (const [re, kind] of RULES) {
			const m = re.exec(rest);
			if (!m) continue;
			if (kind !== null) yield { kind, text: m[0], at };
			at += m[0].length;
			continue outer;
		}
		throw new SyntaxError(`Unexpected '${src[at]}' at ${at}`);
	}
	yield { kind: Kind.End, text: '', at };
}
