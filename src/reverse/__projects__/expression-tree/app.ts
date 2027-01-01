import { Lexer, TokenKind } from './lexer';
import { evaluate, parse, print } from './ast';
export function main(): void {
	for (const src of [
		'1 + 2 * 3',
		'(1 + 2) * -3',
		'2 ^ 3 ^ 2',
		'max(1, 4, x) - y',
		'10 / 4 % 2',
		'1 +',
		'2 $ 3',
		'foo(1)',
		'x y',
	]) {
		try {
			const t = parse(src);
			console.log(`${src} => ${print(t)} = ${evaluate(t, { x: 7, y: 2 })}`);
		} catch (e) {
			console.log(`${src} => ${(e as Error).name}: ${(e as Error).message}`);
		}
	}
	console.log(
		[...new Lexer('a1 <= 3.5')].map((t) => `${TokenKind[t.kind]}:${t.text}@${t.at}`).join(' '),
	);
}
