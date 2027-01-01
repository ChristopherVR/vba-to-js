// Two files with functions and constants of the same names: each import is that of its own file.
import * as table from './reports/table';
import { show, title, total } from './reports/text';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function all(): Promise<void> {
	await show(['one', title('two')]);
	const rows = new Map([
		['a', 1],
		['bc', 2.25],
	]);
	console.log(await table.show(rows), table.title('bc'), table.total(rows));
	console.log(table.empty.size, total(['x', 'y']));
}

function files(): void {
	const folder = join(tmpdir(), 'vbatojs-same-names');
	rmSync(folder, { recursive: true, force: true });
	mkdirSync(folder);
	for (const [name, text] of [
		['b.txt', 'two\nlines'],
		['a.txt', 'caf\u00e9'],
	] as const)
		writeFileSync(join(folder, name), text);
	const read = readdirSync(folder)
		.sort()
		.map((n) => readFileSync(join(folder, n), 'utf8').split('\n').length);
	console.log(read, existsSync(join(folder, 'c.txt')));
	try {
		readFileSync(join(folder, 'c.txt'), 'utf8');
	} catch (e) {
		console.log((e as NodeJS.ErrnoException).code, e instanceof Error);
	}
	rmSync(folder, { recursive: true });
}

export async function main(): Promise<void> {
	await all();
	files();
}
