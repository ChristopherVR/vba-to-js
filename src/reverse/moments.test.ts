// Dates of hand-written TypeScript: the VBA gives what TypeScript gives where the zone is UTC.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const written = (body: string) =>
	reverseModules([
		{ fileName: 'main.ts', source: `export function run(): void {\n${body}\n}\n` },
	]);

async function printed(body: string): Promise<readonly string[]> {
	const { modules, diagnostics } = written(body);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const { lines, error } = await runVba(modules, 'main.run');
	expect(error).toBeNull();
	return lines;
}

it('counts milliseconds from 1970', async () => {
	expect(
		await printed(`const a = new Date(2024, 1, 28), b = new Date('2024-03-01T12:00:00Z');
console.log(a.getTime(), (b.getTime() - a.getTime()) / 3600000, +b - +a);
console.log(Date.UTC(2020, 1, 1), new Date(1709596800123).toISOString(), new Date(-1).toISOString());
console.log(new Date(b.getTime() + 86400000).getDate(), b > a, Date.now() > a.getTime());`),
	).toEqual([
		'1709078400000 60 216000000',
		'1580515200000 2024-03-05T00:00:00.123Z 1969-12-31T23:59:59.999Z',
		'2 true true',
	]);
});

it.each([
	['2024', '2024-01-01T00:00:00.000Z'],
	['2024-02-30', '2024-03-01T00:00:00.000Z'],
	['2024-03-05T10:20:30.5Z', '2024-03-05T10:20:30.500Z'],
	['2024-03-05T10:20:30+02:00', '2024-03-05T08:20:30.000Z'],
	['3/5/2024 14:30', '2024-03-05T14:30:00.000Z'],
	['March 5, 2024 3:30 PM', '2024-03-05T15:30:00.000Z'],
	['Tue, 05 Mar 2024 10:00:00 GMT', '2024-03-05T10:00:00.000Z'],
	['2024-13-01', 'invalid'],
	['soon', 'invalid'],
	['', 'invalid'],
])('reads %j as a date', async (text, expected) => {
	expect(
		await printed(`const d = new Date(${JSON.stringify(text)});
console.log(isNaN(d.getTime()) ? 'invalid' : d.toISOString());`),
	).toEqual([expected]);
});

it('writes a setter as a store, and dates in JSON as ISO text', async () => {
	expect(
		await printed(`const from = new Date(2024, 0, 31);
const c = new Date(from);
c.setMonth(1);
c.setHours(9, 30, 0, 0);
console.log(c.toISOString(), from.getDate(), JSON.stringify({ c }));
for (const d = new Date(2024, 1, 28); d < new Date(2024, 2, 2); d.setDate(d.getDate() + 1))
	console.log(d.toDateString());`),
	).toEqual([
		'2024-03-02T09:30:00.000Z 31 {"c":"2024-03-02T09:30:00.000Z"}',
		'Wed Feb 28 2024',
		'Thu Feb 29 2024',
		'Fri Mar 01 2024',
	]);
});

it.each([
	['a parameter', 'const f = (d: Date): void => { d.setDate(1); }; f(new Date());'],
	['a kept date', 'const all: Date[] = []; const d = new Date(); all.push(d); d.setDate(1);'],
])('refuses a setter of %s, which others would see', (_, body) => {
	const errors = written(body).diagnostics.filter((d) => d.severity === 'error');
	expect(errors.map((d) => d.message)).toEqual([expect.stringContaining('work on a copy')]);
});

it('works out whole numbers that VBA would let overflow as Doubles', async () => {
	const body = `const W = 640, H = 480, DAY = 24 * 60 * 60 * 1000;
let sum = 0;
for (let i = 50000; i < 50002; i++) sum += i * i;
console.log(W * H, DAY, sum, 'abc'.length * 1000000000, 30000 + 30000);
console.log('abc'.length + 1, 'abc'.length * 2);`;
	expect(await printed(body)).toEqual(['307200 86400000 5000100001 3000000000 60000', '4 6']);
	const code = written(body).modules.find((m) => m.name === 'main')?.code;
	expect(code).toContain('24 * 60 * 60# * 1000');
	expect(code).toContain('Len("abc") * 2)');
});
