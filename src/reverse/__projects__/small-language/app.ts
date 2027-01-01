import { Interpreter } from './interp';
const PROGRAMS = [
	'let a = 1; let b = a + 2 * 3; print(a, b, -b % 4, "x" + b, !b, nil || "or", 0 && 1);',
	'fn fib(n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); }\nprint(fib(12));',
	'fn counter() { let n = 0; return fn () { n = n + 1; return n; }; }\nlet c = counter(); let d = counter(); c(); c(); print(c(), d(), c); // closures',
	'let i = 0; let s = ""; while (i < 5) { if (i % 2 == 0) s = s + i; else { s = s + "-"; } i = i + 1; } print(s, max(3, i, 4), "q\\"t");',
	'print(missing);',
	'let x = 1;\nlet = 2;',
	'print(1)(2);',
	'while (true) { }',
	'let z = 3 $ 4;',
	'{ let q = 1; } print(q);',
];
export function main(): void {
	for (const p of PROGRAMS) {
		const it = new Interpreter({ max: (...xs) => Math.max(...(xs as number[])) });
		try {
			it.run(p);
		} catch (e) {
			it.out.push(e instanceof Error ? `${e.name}: ${e.message}` : 'return');
		}
		console.log(it.out.join(' | '));
	}
}
