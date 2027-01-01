import { CellError, cellOf, FUNCTIONS, isFunction, nameOf, type Cell, type Expr } from './model';
export class Sheet {
	#texts = new Map<string, string>();
	#cache = new Map<string, number | CellError>();
	#open: Set<string> = new Set();
	reads = 0;
	set(name: string, text: string | number): this {
		this.#texts.set(name, String(text));
		this.#cache.clear();
		return this;
	}
	get(name: string): number | string {
		const v = this.#value(name);
		return v instanceof CellError ? v.code : v;
	}
	#value(name: string): number | CellError {
		const known = this.#cache.get(name);
		if (known !== undefined) return known;
		if (this.#open.has(name)) return new CellError('#CYCLE');
		this.#open.add(name);
		this.reads++;
		let v: number | CellError;
		try {
			const text = this.#texts.get(name) ?? '0';
			v = text.startsWith('=') ? this.#eval(parse(text.slice(1))) : Number(text);
		} catch (e) {
			if (!(e instanceof CellError)) throw e;
			v = e;
		} finally {
			this.#open.delete(name);
		}
		this.#cache.set(name, v);
		return v;
	}
	#need(c: Cell): number {
		const v = this.#value(nameOf(c));
		if (v instanceof CellError) throw v;
		return v;
	}
	#eval(e: Expr): number {
		switch (e.kind) {
			case 'num':
				return e.value;
			case 'ref':
				return this.#need(e.cell);
			case 'range':
				throw new CellError('#REF');
			case 'op': {
				const a = this.#eval(e.left),
					b = this.#eval(e.right);
				if (e.op === '/' && b === 0) throw new CellError('#DIV/0');
				return e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : a / b;
			}
			case 'call':
				return FUNCTIONS[e.name](
					e.args.flatMap((a) =>
						a.kind === 'range'
							? [...cells(a.from, a.to)].map((c) => this.#need(c))
							: [this.#eval(a)],
					),
				);
		}
	}
}
function* cells(from: Cell, to: Cell) {
	for (let row = from.row; row <= to.row; row++)
		for (let col = from.col; col <= to.col; col++) yield { row, col };
}
export function parse(text: string): Expr {
	const tokens = text.match(/[A-Z]+\d+|[A-Z]+|\d+(?:\.\d+)?|[-+*\/():,]/g) ?? [];
	let i = 0;
	const take = (t: string) => tokens[i] === t && !!++i;
	const factor = (): Expr => {
		const t = tokens[i++];
		if (t === undefined) throw new CellError('#REF');
		if (t === '(') {
			const e = sum();
			take(')');
			return e;
		}
		if (t === '-') return { kind: 'op', op: '-', left: { kind: 'num', value: 0 }, right: factor() };
		if (/^\d/.test(t)) return { kind: 'num', value: +t };
		if (/\d$/.test(t)) {
			const from = cellOf(t);
			return take(':')
				? { kind: 'range', from, to: cellOf(tokens[i++]!) }
				: { kind: 'ref', cell: from };
		}
		if (!isFunction(t)) throw new CellError('#NAME');
		const args: Expr[] = [];
		if (take('('))
			while (!take(')')) {
				args.push(sum());
				take(',');
			}
		return { kind: 'call', name: t, args };
	};
	const chain =
		(next: () => Expr, ...ops: ('+' | '-' | '*' | '/')[]) =>
		(): Expr => {
			let left = next();
			for (let op; (op = ops.find(take));) left = { kind: 'op', op, left, right: next() };
			return left;
		};
	const product = chain(factor, '*', '/');
	const sum: () => Expr = chain(product, '+', '-');
	return sum();
}
