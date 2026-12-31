// Programs that change arrays under several names, made from a seed: variables, fields, records,
// Maps, lists of lists, closures, loops and functions that change what they are given.

const HEAD = `
interface Rec { list: number[]; rows: number[][]; m: Map<string, number[]> }
class Box {
	items: number[] = [1];
	rows: number[][] = [[1], [2, 3]];
	constructor(items?: number[]) { if (items) this.items = items; }
	add(n: number): number { this.items.push(n); return this.items.length; }
	all(): number[] { return this.items; }
	viaLocal(n: number): number { const own = this.items; own.push(n); return this.items.length; }
	take(xs: number[]): void { this.items = xs; }
}
function grow(xs: number[], n: number): number { xs.push(n); return xs.length; }
const add = (xs: number[], n: number): void => { xs.push(n); };
function apply(f: (xs: number[], n: number) => void, xs: number[], n: number): void { f(xs, n); }
function drop(xs: number[]): number { return xs.pop() ?? -1; }
function pick(r: Rec, n: number): number[] { return n % 2 ? r.list : r.rows[0]!; }
function widen(rows: number[][], n: number): void { for (const r of rows) r.push(n); }
function put(r: Rec, n: number): void { const xs = r.list; if (n > 3) xs.push(n); else r.list = [n]; }
function renew(xs: number[], n: number): number { if (n > 4) xs = [n]; xs.push(n); return xs.length; }
function both(xs: number[], n: number): number { xs.push(n); xs = n % 2 ? [n] : xs; if (xs.length > 1) xs[1] = n; return xs.length; }
function other(xs: number[], ys: number[], n: number): number { xs = ys; xs.push(n); return ys.length; }
function last(xs: number[], rows: number[][], n: number): void { xs.push(n); xs = rows[0]!; xs.push(n + 1); }
function swap(rows: number[][], n: number): void { if (rows.length < 2) return; const t = rows[0]!; rows[0] = rows[1]!; rows[1] = t; for (const r of rows) { r.push(n); r[0] = n; } }
function flip(rows: number[][]): void { for (let i = 0, j = rows.length - 1; i < j; i++, j--) [rows[i], rows[j]] = [rows[j]!, rows[i]!]; }
function copied(rows: number[][], n: number): number[][] { const made = rows.map((r) => [...r]); if (made[0]) made[0]!.push(n); return made; }
function maybe(xs: number[] | undefined, rows: number[][], n: number): void { if (!xs) return; xs.push(n); if (n > 5) rows.push(xs); }
function sum(xs: number[]): number { let t = 0; for (const x of xs) t += x; return t; }
`;

/** A generator of numbers that gives the same ones for the same seed. */
function numbers(seed: number): (n: number) => number {
	let s = seed * 7919 + 17;
	return (n) => {
		s = (s * 1103515245 + 12345) % 2147483648;
		return Math.floor((s / 2147483648) * n);
	};
}

/** A program with `count` statements in \`main\`. */
export function aliasProgram(seed: number, count: number): string {
	const next = numbers(seed);
	const one = <T>(list: readonly T[]): T => list[next(list.length)] as T;
	let names = 0;
	const lists = ['a', 'b'];
	const n = (): string => String(next(9));
	const place = (): string =>
		one([
			...lists,
			one(lists),
			'r.list',
			'r.rows[0]!',
			'r.rows[1]!',
			"r.m.get('k')!",
			'x.items',
			'y.items',
			'x.rows[1]!',
			'g[0]!',
			'g[g.length - 1]!',
		]);
	const change = (at: string): string =>
		one([
			`${at}.push(${n()});`,
			`if (${at}.length) ${at}[0] = ${n()};`,
			`${at}.unshift(${n()});`,
			`${at}.reverse();`,
			`grow(${at}, ${n()});`,
			`drop(${at});`,
			`add(${at}, ${n()});`,
			`apply(add, ${at}, ${n()});`,
			`apply((xs: number[], n: number) => { if (xs.length) xs[0] = n; }, ${at}, ${n()});`,
			`if (${at}.length > 6) ${at}.length = 2;`,
			`if (${at}.length > 3) { ${at}.pop(); }`,
			`console.log(${at}.push(${n()}));`,
			`${at}.splice(0, 1);`,
			`renew(${at}, ${n()});`,
			`both(${at}, ${n()});`,
			`other(${place()}, ${at}, ${n()});`,
			`last(${at}, ${one(['g', 'r.rows', 'x.rows'])}, ${n()});`,
		]);
	const show = (): string =>
		"console.log(a.join(), b.join(), r.list.join(), r.rows.map((q) => q.join('+')).join(), r.m.get('k')!.join(), x.items.join(), y.items.join(), x.rows.map((q) => q.join('+')).join(), g.map((q) => q.join('+')).join(), Object.values(by).map((q) => q.join('+')).join());";
	const statement = (depth: number): string => {
		const own = lists.length;
		const inner = (): string => {
			const text = Array.from({ length: 1 + next(3) }, () => statement(depth + 1)).join(' ');
			lists.length = own;
			return text;
		};
		const kind = next(depth < 2 ? 25 : 13);
		switch (kind) {
			case 0:
			case 1: {
				const from = place();
				const name = `v${names++}`;
				if (!next(4)) {
					lists.push(name);
					return one([
						`const { list: ${name} } = r; ${change(name)}`,
						`const [${name} = [0]] = g; ${change(name)}`,
						`const ${name} = g.pop()!; ${change(name)} g.push(${name});`,
						`const ${name} = by['p'] ?? []; ${name}.push(${n()}); by['p'] = ${name};`,
						`const ${name} = pick(r, ${n()}).slice(); ${change(name)}`,
						`let ${name} = by['q']; if (!${name}) { ${name} = ${from}; by['q'] = ${name}; } ${name}.push(${n()});`,
					]);
				}
				lists.push(name);
				return `const ${name} = ${from}; ${change(name)}`;
			}
			case 2:
				return `${one(['a', 'b', 'r.list', 'x.items', 'r.rows[1]', 'g[0]'])} = ${place()};`;
			case 3:
				return `r.m.set('k', ${place()});`;
			case 4:
				return one([
					`x.add(${n()});`,
					`y.add(${n()});`,
					`x.viaLocal(${n()});`,
					`x.all().push(${n()});`,
				]);
			case 5:
				return one([`put(r, ${n()});`, `widen(g, ${n()});`, `widen(r.rows, ${n()});`]);
			case 6:
				if (next(5)) return change(place());
				return `pick(r, ${n()}).push(${n()});`;
			case 7:
				return one([`x.take(${place()});`, `g.push(${place()});`, `g.push([${n()}]);`]);
			case 8:
				return `console.log(sum(${place()}), ${place()}.length);`;
			case 13:
				return `for (const e of ${one(['g', 'r.rows', 'x.rows'])}) { ${change('e')} }`;
			case 14:
				return `if (${place()}.length > ${n()}) { ${inner()} } else { ${inner()} }`;
			case 15:
				return `for (let i${names} = 0; i${names} < 2; i${names++}++) { ${inner()} }`;
			case 16:
				return `${one(['g', 'r.rows'])}.forEach((e) => { ${change('e')} });`;
			case 17:
				return one([
					`for (const [k, l] of r.m) { l.push(k.length); }`,
					`for (const l of r.m.values()) { ${change('l')} }`,
					`for (const [k, l] of Object.entries(by)) { l.push(k.length); }`,
					`for (const l of Object.values(by)) { ${change('l')} }`,
				]);
			case 18: {
				const f = `f${names++}`;
				return `{ const ${f} = () => { ${change(place())} }; ${f}(); ${show()} ${f}(); }`;
			}
			case 20: {
				const rows = one(['g', 'r.rows', 'x.rows']);
				return one([
					`swap(${rows}, ${n()});`,
					`flip(${rows});`,
					`if (${rows}.length > 1) { [${rows}[0], ${rows}[1]] = [${rows}[1]!, ${rows}[0]!]; ${rows}[1]!.push(${n()}); }`,
				]);
			}
			case 21:
				return `for (const e of ${one(['g', 'r.rows', 'x.rows'])}) { ${change('e')} ${change('e')} }`;
			case 23: {
				const rows = one(['g', 'r.rows', 'x.rows', "r.m.get('k')", "by['p']"]);
				const isRow = rows.includes("'");
				if (isRow) return `${rows}?.push(${n()});`;
				return one([
					`${rows}.at(-1)?.push(${n()});`,
					`${rows}[${next(4)}]?.push(${n()});`,
					`${rows}[${next(3)}]?.reverse();`,
					`{ const q = ${rows}.at(-1); if (q) { q.push(${n()}); q[0] = ${n()}; } }`,
					`${rows}.at(0)?.unshift(${n()});`,
				]);
			}
			case 24:
				return `maybe(${one([place(), 'undefined'])}, ${one(['g', 'r.rows', 'x.rows'])}, ${n()});`;
			case 22:
				return one([
					`r.rows = copied(r.rows, ${n()});`,
					`x.rows = x.rows.map((e) => [...e, ${n()}]);`,
					`for (let c${names} = 0; c${names} < 3; c${names++}++) r.rows = copied(r.rows, ${n()});`,
				]);
			case 19:
				return `y = new Box(${place()});`;
			default:
				return change(place());
		}
	};
	const body = Array.from({ length: count }, () => `\t${statement(0)}\n\t${next(3) ? show() : ''}`);
	return `${HEAD}export function main(): void {
	let a = [1, 2]; let b = [3]; const r: Rec = { list: [4], rows: [[5], [6]], m: new Map([['k', [7]]]) };
	const x = new Box(); let y = new Box(); const g: number[][] = [[8], [9]]; const by: Record<string, number[]> = { p: [0] };
${body.join('\n')}
	${show()}
}
`;
}
