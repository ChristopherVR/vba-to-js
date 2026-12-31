// Cells with formulas that need each other, ranges, and errors of three kinds.
type Cell = { raw: string; value: number | string | null; error?: string };
class CycleError extends Error {
	constructor(readonly path: string[]) {
		super(`cycle ${path.join('>')}`);
		this.name = 'CycleError';
	}
}
class Sheet {
	readonly #cells = new Map<string, Cell>();
	set(at: string, raw: string): this {
		this.#cells.set(at, { raw, value: null });
		return this;
	}
	get(at: string): number | string | null {
		return this.#cells.get(at)?.value ?? null;
	}
	recalc(): void {
		const done = new Set<string>();
		for (const k of [...this.#cells.keys()].sort()) {
			try {
				this.#eval(k, done, []);
			} catch (e) {
				const c = this.#cells.get(k)!;
				c.error =
					e instanceof CycleError ? `#CYCLE(${e.path.length})` : `#ERR ${(e as Error).message}`;
				c.value = null;
			}
		}
	}
	#eval(k: string, done: Set<string>, path: string[]): number | string | null {
		const c = this.#cells.get(k);
		if (!c) return null;
		if (done.has(k)) return c.value;
		if (path.includes(k)) throw new CycleError([...path, k]);
		if (!c.raw.startsWith('=')) {
			const n = Number(c.raw);
			c.value = c.raw !== '' && !Number.isNaN(n) ? n : c.raw;
			done.add(k);
			return c.value;
		}
		const next = [...path, k];
		let at = 1;
		const src = c.raw;
		const num = (v: number | string | null): number => {
			if (typeof v === 'string') throw new TypeError(`not a number: ${v}`);
			return v ?? 0;
		};
		const atom = (): number => {
			const m =
				/^\s*(?:(\d+(?:\.\d+)?)|(SUM|MAX|MIN)\(([A-Z]\d+):([A-Z]\d+)\)|([A-Z]\d+)|(\())/.exec(
					src.slice(at),
				);
			if (!m) throw new SyntaxError(`at ${at}`);
			at += m[0].length;
			if (m[1]) return parseFloat(m[1]);
			if (m[2]) {
				const xs = this.#range(m[3]!, m[4]!).map((r) => num(this.#eval(r, done, next)));
				return m[2] === 'SUM'
					? xs.reduce((a, b) => a + b, 0)
					: m[2] === 'MAX'
						? Math.max(...xs)
						: Math.min(...xs);
			}
			if (m[5]) return num(this.#eval(m[5], done, next));
			const v = sum();
			at++;
			return v;
		};
		const term = (): number => {
			let v = atom();
			while (src[at] === '*' || src[at] === '/') {
				const op = src[at++];
				const r = atom();
				if (op === '/' && r === 0) throw new RangeError('div 0');
				v = op === '*' ? v * r : v / r;
			}
			return v;
		};
		const sum = (): number => {
			let v = term();
			while (src[at] === '+' || src[at] === '-') v += src[at++] === '+' ? term() : -term();
			return v;
		};
		c.value = sum();
		done.add(k);
		return c.value;
	}
	#range(a: string, b: string): string[] {
		const out: string[] = [];
		for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++)
			for (let r = +a.slice(1); r <= +b.slice(1); r++) out.push(String.fromCharCode(c) + r);
		return out;
	}
	dump(): string {
		return [...this.#cells].map(([k, c]) => `${k}=${c.error ?? c.value}`).join(' ');
	}
}
export function main(): void {
	const s = new Sheet()
		.set('A1', '2')
		.set('A2', '3.5')
		.set('A3', '=A1*A2+1')
		.set('B1', '=SUM(A1:A3)')
		.set('B2', '=(B1-1)/2')
		.set('C1', '=C2')
		.set('C2', '=C1+1')
		.set('D1', 'text')
		.set('D2', '=D1+1')
		.set('D3', '=A1/(A1-2)')
		.set('E1', '=MAX(A1:B2)')
		.set('E2', '=A1+');
	s.recalc();
	console.log(s.dump());
	console.log(s.get('B2'), s.get('Z9'), s.get('D1'));
}
