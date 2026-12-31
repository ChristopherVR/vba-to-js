// A spreadsheet-like table whose rows and column views share arrays, and a text layout.
class Table {
	readonly rows: (string | number)[][] = [];
	private selected: (string | number)[] | null = null;
	constructor(readonly names: string[]) {}
	add(...cells: (string | number)[]): (string | number)[] {
		const row = [...cells];
		this.rows.push(row);
		return row;
	}
	select(i: number): void {
		this.selected = this.rows[i] ?? null;
	}
	edit(col: string, v: string | number): boolean {
		const at = this.names.indexOf(col);
		if (!this.selected || at < 0) return false;
		this.selected[at] = v;
		return true;
	}
	sortBy(col: string): void {
		const at = this.names.indexOf(col);
		this.rows.sort((a, b) => (a[at]! < b[at]! ? -1 : a[at]! > b[at]! ? 1 : 0));
	}
	toString(): string {
		return [this.names, ...this.rows].map((r) => r.join(',')).join('\n');
	}
}
const swap = <T>(list: T[], i: number, j: number): void => {
	const t = list[i]!;
	list[i] = list[j]!;
	list[j] = t;
};
export function main(): void {
	const names = ['name', 'qty'];
	const t = new Table(names);
	const pear = t.add('pear', 4);
	t.add('fig', 7);
	t.add('apple', 1);
	t.select(0);
	t.sortBy('name');
	console.log(t.edit('qty', 40), t.edit('none', 1), pear);
	pear[0] = 'PEAR';
	names.push('note');
	pear.push('ok');
	console.log(`${t}`);
	swap(t.rows, 0, 2);
	swap(pear, 0, 1);
	console.log(
		t.rows[0] === pear,
		t.rows.map((r) => r.length),
		t.rows,
	);
	const picked = [t.rows[1]!, t.rows[0]!];
	for (const r of picked) r.unshift('#');
	console.log(
		String(t).split('\n').at(-1),
		picked.map((r) => r[0]),
	);
	const total = t.rows.reduce(
		(s, r) => s + r.filter((c): c is number => typeof c === 'number').reduce((a, b) => a + b, 0),
		0,
	);
	console.log(total, t.names === names, t.names.length);
}
