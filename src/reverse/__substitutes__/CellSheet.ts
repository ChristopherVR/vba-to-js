// Cells with formulas, what depends on them, and a cycle.
type Ref = `${string}${number}`;
interface Cell {
	formula: string;
	value: number | null;
	deps: Set<string>;
}
class CycleError extends Error {
	override name = 'CycleError';
	constructor(readonly path: readonly string[]) {
		super(`cycle: ${path.join(' -> ')}`);
	}
}
class Sheet {
	private cells: Record<string, Cell> = {};
	set(ref: Ref, formula: string): this {
		const deps = new Set(formula.match(/[A-Z]\d+/g) ?? []);
		this.cells[ref] = { formula, value: null, deps };
		this.invalidate(ref);
		return this;
	}
	private invalidate(ref: string, seen: Set<string> = new Set()): void {
		if (seen.has(ref)) return;
		seen.add(ref);
		const c = this.cells[ref];
		if (c) c.value = null;
		for (const [k, v] of Object.entries(this.cells)) if (v.deps.has(ref)) this.invalidate(k, seen);
	}
	get(ref: string, path: string[] = []): number {
		if (path.includes(ref)) throw new CycleError([...path, ref]);
		const c = this.cells[ref];
		if (!c) return 0;
		return (c.value ??= this.sum(c.formula, [...path, ref]));
	}
	private sum(f: string, path: string[]): number {
		return f
			.split('+')
			.map((t) => t.trim())
			.reduce(
				(acc, t) =>
					acc +
					t
						.split('*')
						.map((x) => (/^[A-Z]\d+$/.test(x.trim()) ? this.get(x.trim(), path) : +x))
						.reduce((a, b) => a * b, 1),
				0,
			);
	}
}
export function main(): void {
	const s = new Sheet().set('A1', '2').set('B1', 'A1*3 + 1').set('C1', 'B1 + A1*B1');
	console.log(s.get('C1'), s.get('Z9'));
	s.set('A1', '5');
	console.log(s.get('C1'), s.get('B1'));
	s.set('A1', 'C1');
	try {
		s.get('B1');
	} catch (e) {
		if (e instanceof CycleError) console.log(e.name, e.message, e.path.length);
	}
}
