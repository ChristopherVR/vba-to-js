// A CSV file read, and a table with columns that say how to write their cells.
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
type Cell = string | number | boolean | null;
interface Column<T> {
	key: keyof T & string;
	title: string;
	width: number;
	align?: 'left' | 'right';
	format?: (v: Cell) => string;
}
interface Row {
	id: number;
	name: string;
	price: number;
	active: boolean;
}
function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					cell += '"';
					i++;
				} else quoted = false;
			} else cell += c;
		} else if (c === '"') quoted = true;
		else if (c === ',') {
			row.push(cell);
			cell = '';
		} else if (c === '\n') {
			row.push(cell);
			rows.push(row);
			row = [];
			cell = '';
		} else if (c !== '\r') cell += c;
	}
	if (cell || row.length) {
		row.push(cell);
		rows.push(row);
	}
	return rows;
}
const toRow = ([id, name, price, active]: string[]): Row => ({
	id: Number(id),
	name: name ?? '',
	price: parseFloat(price ?? '0'),
	active: active === 'true',
});
function render<T extends object>(rows: readonly T[], columns: readonly Column<T>[]): string {
	const line = (cells: string[]): string =>
		cells
			.map((c, i) => {
				const { width, align = 'left' } = columns[i]!;
				return align === 'right' ? c.padStart(width) : c.padEnd(width);
			})
			.join(' | ');
	return [
		line(columns.map((c) => c.title)),
		columns.map((c) => '-'.repeat(c.width)).join('-+-'),
		...rows.map((r) =>
			line(
				columns.map((c) => {
					const v = r[c.key] as Cell;
					return c.format ? c.format(v) : String(v);
				}),
			),
		),
	].join('\n');
}
export function main(): void {
	const file = join(tmpdir(), 'vbatojs_pa.csv');
	writeFileSync(
		file,
		'id,name,price,active\r\n1,"Chair, red",49.5,true\r\n2,"The ""big"" one",120,false\r\n',
	);
	const [head, ...body] = parseCsv(readFileSync(file, 'utf8'));
	unlinkSync(file);
	const rows = body.map(toRow);
	console.log(head, rows[1]);
	console.log(
		render(rows, [
			{ key: 'id', title: '#', width: 3, align: 'right' },
			{ key: 'name', title: 'Name', width: 14 },
			{
				key: 'price',
				title: 'Price',
				width: 8,
				align: 'right',
				format: (v) => Number(v).toFixed(2),
			},
			{ key: 'active', title: 'Ok', width: 3, format: (v) => (v ? 'yes' : 'no') },
		]),
	);
}
