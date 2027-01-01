import parse, { SyntaxProblem } from './parse';
import { derive, Evaluate, Print, simplify } from './visitors';
const show = new Print();
export function main(): void {
	for (const [text, env] of [
		['1 + 2 * 3', {}],
		['(1+2)*x ^ 2 ^ 1', { x: 3 }],
		['a - (b - c) / 2', { a: 10, b: 6, c: 2 }],
		['y * 2', {}],
	] as [string, Record<string, number>][]) {
		const n = parse(text);
		try {
			console.log(n.accept(show), '=', n.accept(new Evaluate(env)));
		} catch (e) {
			console.log((e as Error).name, (e as Error).message);
		}
	}
	for (const t of ['x * x + 3 * x + 1', 'x ^ 3 / 2', '(x + 1) ^ 2 * 0 + 5 * 1']) {
		const d = derive(parse(t), 'x');
		console.log(d.accept(show), '=>', simplify(d).accept(show));
	}
	for (const bad of ['1 +', '(1', '1 2', '$'])
		try {
			parse(bad);
		} catch (e) {
			if (e instanceof SyntaxProblem) console.log(e.at, e.message);
		}
}
