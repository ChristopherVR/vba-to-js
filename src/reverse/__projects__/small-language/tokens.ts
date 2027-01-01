export const KINDS = ['number', 'text', 'name', 'punct', 'end'] as const;
export type Kind = (typeof KINDS)[number];
export interface Token {
	kind: Kind;
	text: string;
	line: number;
}
const RULES: [Kind | null, RegExp][] = [
	[null, /^\s+|^\/\/.*/],
	['number', /^\d+(\.\d+)?/],
	['text', /^"(?:[^"\\]|\\.)*"/],
	['name', /^[a-z_]\w*/i],
	['punct', /^(?:=>|[=!<>]=|&&|\|\||[-+*\/%=<>!(){},;])/],
];
export function* tokenize(source: string): Generator<Token, void, undefined> {
	let rest = source,
		line = 1;
	outer: while (rest) {
		for (const [kind, rule] of RULES) {
			const m = rule.exec(rest);
			if (!m) continue;
			if (kind) yield { kind, text: m[0], line };
			line += m[0].split('\n').length - 1;
			rest = rest.slice(m[0].length);
			continue outer;
		}
		throw new SyntaxError(`line ${line}: ${rest[0]}`);
	}
	yield { kind: 'end', text: '', line };
}
