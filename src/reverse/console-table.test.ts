import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

async function printed(body: string): Promise<string> {
	const source = `class Point { constructor(public x: number, private y: number) {} }\nexport function main(): void {\n${body}\n}\n`;
	const { modules, diagnostics } = reverseModules([{ fileName: 'app.ts', source }]);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const { lines, error } = await runVba(modules, 'app.main');
	expect(error).toBeNull();
	return lines.join('\n');
}

describe('console.table', () => {
	it('prints a line for each object and a column for each field', async () => {
		expect(await printed("console.table([{ a: 1, b: 'x' }, { a: 2, c: true }]);")).toBe(
			[
				'+---------+---+-----+------+',
				'| (index) | a | b   | c    |',
				'+---------+---+-----+------+',
				"| 0       | 1 | 'x' |      |",
				'| 1       | 2 |     | true |',
				'+---------+---+-----+------+',
			].join('\n'),
		);
	});

	it('has a column for values that are no objects, and prints only the fields that are asked for', async () => {
		expect(
			await printed(
				"console.table(['p', 20, { z: 1 }]);\nconsole.table([{ a: 1, b: 2 }], ['b']);\nconsole.table(5);",
			),
		).toBe(
			[
				'+---------+---+--------+',
				'| (index) | z | Values |',
				'+---------+---+--------+',
				"| 0       |   | 'p'    |",
				'| 1       |   | 20     |',
				'| 2       | 1 |        |',
				'+---------+---+--------+',
				'+---------+---+',
				'| (index) | b |',
				'+---------+---+',
				'| 0       | 2 |',
				'+---------+---+',
				'5',
			].join('\n'),
		);
	});

	it('takes an object of objects, arrays of arrays and objects of classes', async () => {
		expect(
			await printed(
				'console.table({ first: { n: 1 }, second: { n: -2, d: [1, 2] } });\nconsole.table([[1, null]]);\nconsole.table([new Point(3, 4)]);',
			),
		).toBe(
			[
				'+---------+----+----------+',
				'| (index) | n  | d        |',
				'+---------+----+----------+',
				'| first   | 1  |          |',
				'| second  | -2 | [ 1, 2 ] |',
				'+---------+----+----------+',
				'+---------+---+------+',
				'| (index) | 0 | 1    |',
				'+---------+---+------+',
				'| 0       | 1 | null |',
				'+---------+---+------+',
				'+---------+---+---+',
				'| (index) | x | y |',
				'+---------+---+---+',
				'| 0       | 3 | 4 |',
				'+---------+---+---+',
			].join('\n'),
		);
	});

	it('says that other methods of console have no form', () => {
		const { diagnostics } = reverseModules([
			{ fileName: 'app.ts', source: "export function f(): void {\n\tconsole.group('a');\n}\n" },
		]);
		expect(diagnostics.find((d) => d.severity === 'error')?.message).toMatch(/console\.group/);
	});
});
