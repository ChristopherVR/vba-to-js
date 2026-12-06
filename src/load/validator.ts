// Audits generated JavaScript before it is evaluated. The emitter already refuses bad names; this
// is the second, independent line of defence: it re-reads the text and accepts it only when
// - every identifier is a permitted keyword, the runtime object `$`, or a name the text itself
//   declares (let, const, function, parameter, catch, label), and matches the mangling pattern;
// - every property access (`.name`) names an ABI member or value property or a mangled field;
// - there is no computed member access, template literal, regular expression or `new`, `this`,
//   `import`, `eval`, `arguments`, `typeof`, `with`, `class` or `in`.
import { isAllowedIdentifier, isAllowedProperty } from '../emit/names';
import { AuditError, tokenize, type Token } from './tokens';

const KEYWORDS = new Set([
	'let',
	'const',
	'function',
	'async',
	'await',
	'return',
	'if',
	'else',
	'while',
	'break',
	'continue',
	'throw',
	'try',
	'catch',
	'finally',
	'switch',
	'case',
	'default',
	'void',
	'null',
	'true',
	'false',
]);

/** After these tokens a `[` starts an array literal, not a computed member access. */
const VALUE_END = new Set([')', ']']);

export class SandboxValidator {
	/** Throws `AuditError` when `source` is not safe to evaluate. */
	validate(source: string): void {
		const tokens = tokenize(source);
		const declared = this.declarations(tokens);
		tokens.forEach((t, i) => this.check(t, tokens[i - 1], tokens[i + 1], declared));
	}

	private check(
		t: Token,
		prev: Token | undefined,
		next: Token | undefined,
		declared: Set<string>,
	): void {
		if (t.kind === 'punct') {
			if (t.text === '[' && prev && (prev.kind === 'id' || VALUE_END.has(prev.text))) {
				if (!(prev.kind === 'id' && KEYWORDS.has(prev.text))) {
					throw new AuditError('Computed member access is not allowed', t.offset);
				}
			}
			if (
				t.text === '/' &&
				!(prev && (prev.kind === 'id' || prev.kind === 'num' || VALUE_END.has(prev.text)))
			) {
				throw new AuditError('Regular expressions are not allowed', t.offset);
			}
			return;
		}
		if (t.kind !== 'id') return;
		if (prev?.kind === 'punct' && prev.text === '.') {
			if (!isAllowedProperty(t.text))
				throw new AuditError(`Property ${t.text} is not allowed`, t.offset);
			return;
		}
		if (KEYWORDS.has(t.text)) return;
		if (!isAllowedIdentifier(t.text))
			throw new AuditError(`Identifier ${t.text} is not allowed`, t.offset);
		if (t.text !== '$' && !declared.has(t.text)) {
			throw new AuditError(`Identifier ${t.text} is used but never declared`, t.offset);
		}
		void next;
	}

	/** Names the text declares: let/const/function names, parameters, catch bindings, labels. */
	private declarations(tokens: readonly Token[]): Set<string> {
		const names = new Set<string>();
		const add = (t: Token | undefined): void => {
			if (t?.kind === 'id' && !KEYWORDS.has(t.text)) names.add(t.text);
		};
		tokens.forEach((t, i) => {
			const next = tokens[i + 1];
			if (t.kind === 'id' && (t.text === 'let' || t.text === 'const' || t.text === 'function'))
				add(next);
			if (t.kind === 'id' && t.text === 'function') this.params(tokens, i + 2, add);
			if (t.kind === 'id' && t.text === 'catch' && next?.text === '(') add(tokens[i + 2]);
			if (t.kind === 'id' && next?.text === ':' && tokens[i + 2]?.text === 'while') add(t);
			if (t.kind === 'punct' && t.text === '=>') this.arrowParams(tokens, i, add);
		});
		return names;
	}

	/** Parameters of `function name(a, b, ...c)`: `start` is the `(`. */
	private params(
		tokens: readonly Token[],
		start: number,
		add: (t: Token | undefined) => void,
	): void {
		if (tokens[start]?.text !== '(') return;
		for (let i = start + 1; i < tokens.length && tokens[i]?.text !== ')'; i++) add(tokens[i]);
	}

	/** Parameters of `(a, b) =>`: walks back from the arrow to the opening parenthesis. */
	private arrowParams(
		tokens: readonly Token[],
		arrow: number,
		add: (t: Token | undefined) => void,
	): void {
		if (tokens[arrow - 1]?.text !== ')')
			throw new AuditError('Arrow parameters must be parenthesised', tokens[arrow]?.offset ?? 0);
		for (let i = arrow - 2; i >= 0 && tokens[i]?.text !== '('; i--) add(tokens[i]);
	}
}
