// Programs of small generated expressions for the test of the order of evaluation
// (`order/differential.test.ts`). The same seed always gives the same program.

const PRELUDE = `
class Box {
	n = 1;
	items: number[] = [1, 2, 3, 4, 5, 6];
	log = '';
	left = 3;
	mid(a: number, len = this.left): number { this.left = a; return len; }
	up(): number { this.n += 1; return this.n; }
	mark(s: string): string { this.log += s; return s; }
	size(): number { return this.items.length * 10 + this.n; }
	get twice(): number { return this.n * 2; }
	set twice(v: number) { this.n = v + 1; }
	both(a: number, b: number): number { return a * 10 + b + this.n; }
	make(): Box { this.n += 3; return this; }
}
let g = 1;
function next(): number { g += 1; return g; }
function put(v: number): number { g = v; return v; }
function peek(): number { return g; }
function show(a: number, b: number, c: number): string { return \`\${a}/\${b}/\${c}\`; }
function replace(split: number, round = split + g, ...rest: number[]): number { return split - round * 2 + rest.length; }
function extra(a: number, b = a + g): number { return a * 3 + b; }
function sum(a: number, b: number): number { return a + 2 * b; }
function join(a: string, b: string): string { return a + '-' + b; }
function grow(list: number[], v: number): number { list.push(v); return list.length; }
function given(list: number[], v: number): number { if (v > 4) list = [v, 1]; list.push(v); return list.length * 10 + list[0]!; }
function fresh(list: number[], v: number): number { list.push(v); list = list.filter((x) => x > 1); list[0] = v; return list.length; }
function kept(list: number[] | undefined, v: number): number { list = list ?? []; list.unshift(v); return list.length; }
function taken(v: number, list: number[] = [v]): number { const n = list.shift(); while (list.length > 5) { if (list.pop() === v) list = [n!, v]; } list.push(v); return list.length; }
function kind(v: unknown): string { return \`\${typeof v}\${typeof v === 'object' ? 'o' : ''}\${typeof v === 'function' ? 'f' : ''}\`; }
function total(list: number[], k: number): number { let t = k; for (const v of list) t += v; return t; }
function touch(box: Box, v: number): number { box.n = v; return v + 1; }
`;

const STATE = `	let i = 1;
	let j = 2;
	let s = 'a';
	let c = 0;
	const xs = [5, 6, 7, 8, 9, 10, 11];
	const o = { n: 1, m: 2 };
	const b = new Box();
	const ages = new Map<string, number>([['k', 1], ['a', 2]]);
	const bag: { list?: number[] } = { list: [1, 2] };
	const tick = (): number => { c += 1; return c; };
	const right = (a = tick(), chr = a + 1, ...rest: number[]): number => a * 100 + chr * 10 + rest.length;
	const trim = (a: number, b?: number): number => (b === undefined ? a : a - b);
	const add = (l: number[], v = 2): number => { if (v > 5) l = l.slice(1); l.push(v); return l.length; };
	const all = (...ns: number[]): number => ns.reduce((a, v) => a * 2 + v, 0) % 1000;
	const rec: Record<string, number> = { x: 1, y: 2 };
	let err = 4;
	let unset: number | undefined;
	g = 1;`;

const REST =
	'i, j, s, c, xs.join(), o.n, o.m, b.n, b.items.join(), b.log, g, [...ages.values()].join(), bag.list!.join(), err, b.left, Object.values(rec).join()';

class Generator {
	constructor(private state: number) {}

	private below(n: number): number {
		this.state = (this.state * 48271) % 2147483647;
		return this.state % n;
	}

	private one<T>(of: readonly T[]): T {
		return of[this.below(of.length)] as T;
	}

	/** An index of `xs` or `b.items`, whatever happened to them. */
	private index(depth: number): string {
		return this.one([
			() => '0',
			() => '1',
			() => `Math.abs(${this.number(depth)}) % 3`,
			() => 'Math.abs(i) % 3',
			() => 'Math.abs(i++) % 3',
			() => 'Math.abs((j = j + 1)) % 3',
			() => 'next() % 3',
		])();
	}

	number(depth: number): string {
		if (depth <= 0)
			return this.one([
				...[
					'1',
					'3',
					'i',
					'i',
					'j',
					'c',
					'g',
					'o.n',
					'o.m',
					'b.n',
					'b.twice',
					'xs[0]',
					'b.items[1]',
				],
				...[
					'i++',
					'++i',
					'j--',
					'o.n++',
					'++b.n',
					'xs[1]++',
					'next()',
					'tick()',
					'peek()',
					'b.up()',
				],
				...['xs.length', 'b.items.length', 'b.size()', '(i = 7)', '(o.m = 4)', '(xs[0] = 3)'],
				...[
					'xs.push(4)',
					'b.items.push(2)',
					'xs.indexOf(6)',
					'b.twice++',
					'++b.twice',
					'ages.size',
					'bag.list!.length',
					'err',
					'err++',
					'b.left',
					'(b.left += 2)',
					"rec['x']!",
					"rec['y']!++",
				],
			]);
		const n = (): string => this.number(depth - 1);
		const t = (): string => this.text(depth - 1);
		return this.one([
			() => `(${n()} + ${n()})`,
			() => `(${n()} - ${n()})`,
			() => `(${n()} * 2 + ${n()})`,
			() => `sum(${n()}, ${n()})`,
			() => `b.both(${n()}, ${n()})`,
			() => `b.make().both(${n()}, ${n()})`,
			() => `(${this.test(depth - 1)} ? ${n()} : ${n()})`,
			() => `(${n()}, ${n()})`,
			() => `(i = ${n()})`,
			() => `(i += ${n()})`,
			() => `(o.n = ${n()})`,
			() => `(b.n -= ${n()})`,
			() => `(b.twice = ${n()})`,
			() => `(b.twice += ${n()})`,
			() => `ages.set('k', ${n()}).size`,
			() => `(ages.get('k')! + ${n()})`,
			() => `(bag.list?.push(${n()}) ?? 0)`,
			() => `extra(${n()})`,
			() => `replace(${n()})`,
			() => `replace(${n()}, ${n()}, ${n()}, ${n()})`,
			() => `right()`,
			() => `right(${n()})`,
			() => `right(undefined, ${n()})`,
			() => `right(${n()}, unset, ${n()})`,
			() => `trim(${n()}, ${this.one(['unset', 'undefined', '2', 'err--'])})`,
			() => `b.mid(${n()})`,
			() => `b.mid(${n()}, ${n()})`,
			() => `(err = ${n()})`,
			() => `(xs[${this.index(depth - 1)}] = ${n()})`,
			() => `(xs[${this.index(depth - 1)}] += ${n()})`,
			() => `xs[${this.index(depth - 1)}]`,
			() => `b.items[${this.index(depth - 1)}]`,
			() => `xs[${this.index(0)}]++`,
			() => `put(${n()})`,
			() => `touch(b, ${n()})`,
			() => `grow(xs, ${n()})`,
			() => `given(xs, ${n()})`,
			() => `fresh(xs, ${n()})`,
			() => `kept(${this.one(['xs', 'undefined'])}, ${n()})`,
			() => `taken(${n()}, xs)`,
			() => `taken(${n()})`,
			() => `add(xs, ${n()})`,
			() => `add(xs)`,
			() => `all(...xs, ${n()})`,
			() => `all(${n()}, ...b.items.slice(${this.index(depth - 1)}))`,
			() => `total(xs, ${n()})`,
			() => `xs.push(${n()})`,
			() => `b.items.push(${n()})`,
			() => `[${n()}, ${n()}, ${n()}][${this.below(3)}]`,
			() => `Math.max(${n()}, ${n()})`,
			() => `${t()}.length`,
			() => `xs.map((v) => v + ${this.number(0)}).length`,
			() => `xs.reduce((a, v) => a + v, ${n()})`,
		])();
	}

	/** What a closure does: not with an array it shares, which VBA passes to a function as a copy. */
	private captured(): string {
		return this.one([
			...['i++', '(i = v)', '(i += j)', 'o.n++', 'b.up()', 'next()', "(s += 'q').length"],
			...['(b.twice = v)', 'tick()', 'j', 'b.mark(s).length'],
		]);
	}

	private test(depth: number): string {
		const n = (): string => this.number(depth - 1);
		return this.one([
			() => `${n()} > ${n()}`,
			() => `${n()} === ${n()}`,
			() => `(${n()} < ${n()} && ${n()} > 2)`,
			() => `(${n()} < ${n()} || ${n()} > 2)`,
		])();
	}

	text(depth: number): string {
		if (depth <= 0)
			return this.one([
				...['s', "'k'", 'xs.join()', 'b.items.join()', 'b.log', "(s = 'z')", "(s += 'y')"],
				...[
					"b.mark('m')",
					'String(i)',
					'String(i++)',
					'String(b.items.shift())',
					'String(xs.pop())',
				],
			]);
		const n = (): string => this.number(depth - 1);
		const t = (): string => this.text(depth - 1);
		return this.one([
			() => `(${t()} + ${t()})`,
			() => `(${t()} + ${n()})`,
			() => `\`\${${n()}} \${${t()}} \${${n()}}\``,
			() => `join(${t()}, ${t()})`,
			() =>
				`kind(${this.one([t, n, () => 'xs', () => 'o', () => 'tick', () => 'unset', () => 'b.items'])()})`,
			() => `show(${n()}, ${n()}, ${n()})`,
			() => `show(...[${n()}, ${n()}, ${n()}])`,
			() => `[${n()}, ${n()}, ${n()}].join()`,
			() => `[${n()}, ...xs, ${n()}].join()`,
			() => `Object.values({ a: ${n()}, b: ${n()}, c: ${n()} }).join()`,
			() => `Object.values({ ...rec, y: ${n()}, ...rec }).join()`,
			() => `JSON.stringify({ x: ${n()}, ...rec, z: ${n()}, ...{ y: ${n()} } })`,
			() => `(s = ${t()})`,
			() => `b.mark(${t()})`,
			() => `xs.splice(${this.index(depth - 1)}, 1, ${n()}).join()`,
			() => `[...ages.values(), ${n()}, ...ages.values()].join()`,
			() => `xs.slice(${this.index(depth - 1)}).join('+')`,
		])();
	}

	/** The statements of one case. */
	private statements(): string {
		const n = (): string => this.number(this.below(2));
		const t = (): string => this.text(1 + this.below(2));
		return this.one([
			() => `console.log(${t()}, ${n()}, ${t()});`,
			() => `console.log(${n()}, ${n()}, ${n()}, ${n()});`,
			() => `console.log(${this.number(2)}, ${this.text(1)});`,
			() => `const r = ${t()};\n\tconsole.log(r);`,
			() => `let r = ${n()}, q = ${n()}, p = ${n()};\n\tconsole.log(r, q, p);`,
			() => `const r = ${n()}, { p, q } = { p: ${n()}, q: ${n()} };\n\tconsole.log(r, p, q);`,
			() => `const [p, q] = [${n()}, ${n()}];\n\tconsole.log(p, q);`,
			() =>
				`const f = (v: number): number => v + ${this.captured()};\n\tconsole.log(${n()}, f(${n()}), ${n()});`,
			() => `xs[${this.index(1)}] = ${n()};`,
			() => `xs[${this.index(1)}] += ${n()};`,
			() => `b.items[${this.index(1)}] = ${n()};`,
			() => `b.items[${this.index(1)}] += ${n()};`,
			() => `o.n += ${n()};\n\tb.n = ${n()} + ${n()};`,
			() => `i += ${this.number(2)};`,
			() => `if (${this.test(2)}) console.log(${n()}, ${n()});\n\telse console.log(${t()});`,
			() =>
				`let k = 0;\n\twhile (k++ < 3 && ${this.test(1)}) {\n\t\tif (k === 2) continue;\n\t\tconsole.log(k, ${n()}, ${n()});\n\t}`,
			() =>
				`let k = 0;\n\tdo {\n\t\tif (k === 1) continue;\n\t\tconsole.log(k, ${n()});\n\t} while (k++ < 2 && ${this.test(1)});`,
			() => `for (let k = 0; k + ${this.number(0)} * 0 < 2; k++) console.log(${n()}, k, ${n()});`,
			() =>
				`switch (${n()}) {\n\t\tcase ${n()}: console.log('one', ${n()}, ${n()}); break;\n\t\tcase ${n()}: console.log('two', ${n()}); break;\n\t\tdefault: console.log('none', ${n()}, ${n()});\n\t}`,
		])();
	}

	/** A function that sets the variables, runs one case and prints what is left. */
	program(cases: number): string {
		const names = Array.from({ length: cases }, (_, k) => `case${k}`);
		const bodies = names.map((name) => {
			const own = this.statements();
			return `function ${name}(): void {\n${STATE}\n\t${own}\n\tconsole.log(${REST});\n}`;
		});
		const main = `export function main(): void {\n${names.map((n) => `\tconsole.log('${n}');\n\t${n}();`).join('\n')}\n}`;
		return [PRELUDE, ...bodies, main].join('\n');
	}
}

export const generatedProgram = (seed: number, cases: number): string =>
	new Generator(seed * 7919).program(cases);
