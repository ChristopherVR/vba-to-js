// A small spreadsheet: formulas read by a parser of closures, functions kept in a record, and
// errors of a cell that go through try and finally.
interface Cell {
	raw: string;
	value?: number | string;
	busy?: boolean;
}
class Sheet {
	private cells: { [ref: string]: Cell } = {};
	set(ref: string, raw: string | number): this {
		this.cells[ref] = { raw: String(raw) };
		for (const c of Object.values(this.cells)) delete c.value;
		return this;
	}
	get(ref: string): number | string {
		const c = this.cells[ref];
		if (!c) return 0;
		if (c.busy) throw new Error(`#CYCLE ${ref}`);
		if (c.value !== undefined) return c.value;
		c.busy = true;
		try {
			return (c.value = c.raw.startsWith('=')
				? this.eval(c.raw.slice(1))
				: isNaN(Number(c.raw))
					? c.raw
					: Number(c.raw));
		} finally {
			c.busy = false;
		}
	}
	private eval(src: string): number | string {
		const toks =
			src.match(/\d+(?:\.\d+)?|[A-Z]+\d+(?::[A-Z]+\d+)?|[A-Z]+(?=\()|[-+*/(),]|"[^"]*"/g) ?? [];
		let i = 0;
		const peek = () => toks[i];
		const next = () => toks[i++]!;
		const expr = (): any => {
			let v = term();
			while (peek() === '+' || peek() === '-') v = next() === '+' ? v + term() : v - term();
			return v;
		};
		const term = (): any => {
			let v = atom();
			while (peek() === '*' || peek() === '/') {
				const op = next();
				const r = atom();
				if (op === '/' && r === 0) throw new Error('#DIV/0!');
				v = op === '*' ? v * r : v / r;
			}
			return v;
		};
		const atom = (): any => {
			const t = next();
			if (t === undefined) throw new Error('#SYNTAX');
			if (t === '-') return -atom();
			if (t === '(') {
				const v = expr();
				next();
				return v;
			}
			if (t[0] === '"') return t.slice(1, -1);
			if (/^\d/.test(t)) return parseFloat(t);
			if (t.includes(':')) return this.range(t);
			if (peek() === '(') {
				next();
				const args: any[] = [];
				while (peek() !== ')') {
					args.push(expr());
					if (peek() === ',') next();
				}
				next();
				return fns[t]!(args.flat());
			}
			return this.get(t);
		};
		return expr();
	}
	private range(r: string): (number | string)[] {
		const [a, b] = r.split(':') as [string, string];
		const out = [];
		for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++)
			for (let n = +a.slice(1); n <= +b.slice(1); n++)
				out.push(this.get(String.fromCharCode(c) + n));
		return out;
	}
}
const fns: Record<string, (xs: any[]) => any> = {
	SUM: (xs) => xs.reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0),
	MAX: (xs) => Math.max(...xs),
	LEN: ([s]) => String(s).length,
	IF: ([c, a, b]) => (c ? a : b),
	CONCAT: (xs) => xs.join(''),
};
export function main(): void {
	const s = new Sheet();
	s.set('A1', 3)
		.set('A2', 4.5)
		.set('A3', '=A1*A2')
		.set('B1', '=SUM(A1:A3)-1')
		.set('B2', '=IF(A1-3,10,MAX(A1:A3,B1))')
		.set('C1', 'text')
		.set('C2', '=CONCAT(C1,"-",A1)')
		.set('C3', '=LEN(C2)*2');
	for (const r of ['A3', 'B1', 'B2', 'C2', 'C3', 'Z9']) console.log(r, s.get(r));
	s.set('A1', '=B1');
	for (const r of ['A1', 'C2'])
		try {
			console.log(s.get(r));
		} catch (e: any) {
			console.log(e.message);
		}
	s.set('A1', 1);
	console.log(s.get('B1'), s.get('B2'));
	s.set('D1', '=1/(A1-1)');
	try {
		s.get('D1');
	} catch ({ message }: any) {
		console.log(message);
	}
}
