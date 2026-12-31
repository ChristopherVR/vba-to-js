// Spreadsheet: cell references, dependencies, cycles, ranges and formats.
type Cell = { raw: string; value: number | string | null; error?: string };
class Sheet {
	private cells: Record<string, Cell> = {};
	private visiting = new Set<string>();
	set(ref: string, raw: string): this {
		this.cells[ref.toUpperCase()] = { raw, value: null };
		this.recalc();
		return this;
	}
	get(ref: string): number | string {
		const c = this.cells[ref.toUpperCase()];
		return c?.error ?? c?.value ?? '';
	}
	private recalc(): void {
		for (const c of Object.values(this.cells)) {
			c.value = null;
			delete c.error;
		}
		for (const ref of Object.keys(this.cells)) this.eval(ref);
	}
	private eval(ref: string): number | string {
		const cell = this.cells[ref];
		if (!cell) return 0;
		if (cell.error) return cell.error;
		if (cell.value !== null) return cell.value;
		if (this.visiting.has(ref)) {
			cell.error = '#CYCLE';
			return cell.error;
		}
		this.visiting.add(ref);
		try {
			const v = cell.raw.startsWith('=')
				? this.formula(cell.raw.slice(1))
				: isNaN(Number(cell.raw))
					? cell.raw
					: Number(cell.raw);
			if (cell.error) return cell.error;
			return (cell.value = v);
		} catch (e) {
			cell.error = e instanceof Error ? e.message : String(e);
			return cell.error;
		} finally {
			this.visiting.delete(ref);
		}
	}
	private formula(src: string): number {
		const fn = /^(SUM|AVG|MAX|MIN)\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)$/i.exec(src);
		if (fn) {
			const [, name, c1, r1, c2, r2] = fn as unknown as [
				string,
				string,
				string,
				string,
				string,
				string,
			];
			const vals: number[] = [];
			for (let c = c1.charCodeAt(0); c <= c2.charCodeAt(0); c++)
				for (let r = +r1; r <= +r2; r++) {
					const v = this.eval(String.fromCharCode(c) + r);
					if (typeof v === 'number') vals.push(v);
					else if (v.startsWith('#')) throw new Error(v);
				}
			switch (name!.toUpperCase()) {
				case 'SUM':
					return vals.reduce((a, b) => a + b, 0);
				case 'AVG':
					return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
				case 'MAX':
					return Math.max(...vals);
				default:
					return Math.min(...vals);
			}
		}
		const parts = src.match(/[A-Z]+\d+|\d+(?:\.\d+)?|[-+*/]/gi) ?? [];
		let acc = 0,
			op = '+';
		for (const p of parts) {
			if ('+-*/'.includes(p)) {
				op = p;
				continue;
			}
			const v = /^[A-Z]/i.test(p) ? this.eval(p.toUpperCase()) : parseFloat(p);
			if (typeof v !== 'number') throw new Error(v.startsWith('#') ? v : '#VALUE');
			if (op === '+') acc += v;
			else if (op === '-') acc -= v;
			else if (op === '*') acc *= v;
			else {
				if (v === 0) throw new Error('#DIV/0');
				acc /= v;
			}
		}
		return acc;
	}
}
export function main(): void {
	const s = new Sheet();
	s.set('A1', '10').set('A2', '4').set('A3', '=A1/A2').set('B1', 'text').set('B2', '=A3*2+1');
	console.log(s.get('a3'), s.get('B2'), s.get('B1'), s.get('Z9') === '');
	s.set('A2', '0');
	console.log(s.get('A3'), s.get('B2'));
	s.set('A2', '=B2');
	console.log(s.get('A3'), s.get('A2'), s.get('A1'));
	s.set('A2', '5');
	s.set('C1', '=SUM(A1:B2)').set('C2', '=avg(A1:A3)').set('C3', '=MAX(A1:A3)').set('C4', '=B1+1');
	console.log(
		[s.get('C1'), s.get('C2'), s.get('C3'), s.get('C4')]
			.map((v) => (typeof v === 'number' ? v.toFixed(2) : v))
			.join(' '),
	);
}
