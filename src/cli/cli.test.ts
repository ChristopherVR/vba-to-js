import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseArgs } from './args';
import { runCli } from './run';

const dirs: string[] = [];
const tempDir = (): string => {
	const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-cli-'));
	dirs.push(dir);
	return dir;
};
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
	let out = '';
	let err = '';
	const code = await runCli(argv, { stdout: (t) => (out += t), stderr: (t) => (err += t) });
	return { code, out, err };
}

const MODULE =
	'Attribute VB_Name = "Sums"\r\nOption Explicit\r\n\r\n\' Adds two numbers.\r\nPublic Function Add(ByVal a As Long, ByVal b As Long) As Long\r\n    Add = a + b\r\nEnd Function\r\n';

describe('parseArgs', () => {
	it('reads commands and options', () => {
		expect(parseArgs(['translate', 'a.bas', '--out', 'o', '--camel-case'])).toMatchObject({
			command: 'translate',
			inputs: ['a.bas'],
			out: 'o',
			camelCase: true,
		});
		expect(parseArgs(['reverse', 'a.ts', '--helpers=./h'])).toMatchObject({ helpers: './h' });
		expect(parseArgs([]).command).toBe('help');
	});

	it('rejects a bad command line', async () => {
		expect((await run('frob')).code).toBe(2);
		expect((await run('translate')).code).toBe(2);
		expect((await run('reverse', 'a.ts', '--host', 'x')).code).toBe(2);
		expect((await run('compile', 'a.bas', '--camel-case')).code).toBe(2);
	});
});

describe('runCli', () => {
	it('translates a module to standard output and back', async () => {
		const dir = tempDir();
		writeFileSync(join(dir, 'Sums.bas'), MODULE);
		const ts = await run('translate', join(dir, 'Sums.bas'));
		expect(ts.code).toBe(0);
		expect(ts.out).toContain('export function Add(a: Long, b: Long): Long {');
		expect(ts.out).toContain("from 'vba-to-js/helpers'");
		writeFileSync(join(dir, 'Sums.ts'), ts.out);
		const vba = await run('reverse', join(dir, 'Sums.ts'));
		expect(vba.code).toBe(0);
		expect(vba.out).toContain('Public Function Add(ByVal a As Long, ByVal b As Long) As Long');
		expect(vba.out).toContain("' Adds two numbers.");
	});

	it('translates a folder into --out and reports diagnostics with their position', async () => {
		const src = tempDir();
		const out = tempDir();
		writeFileSync(join(src, 'Sums.bas'), MODULE);
		writeFileSync(
			join(src, 'Counter.cls'),
			'VERSION 1.0 CLASS\r\nBEGIN\r\n  MultiUse = -1\r\nEND\r\nAttribute VB_Name = "Counter"\r\nPrivate mCount As Long\r\nPublic Sub Bump()\r\n    mCount = mCount + 1\r\nEnd Sub\r\n',
		);
		const r = await run('translate', src, '--out', out);
		expect(r.code).toBe(0);
		expect(readFileSync(join(out, 'Sums.ts'), 'utf8')).toContain("from './vba-helpers.js'");
		expect(readFileSync(join(out, 'vba-helpers.js'), 'utf8')).not.toMatch(/^import /m);
		// The declarations cover what the project imports, not the whole library.
		const dts = readFileSync(join(out, 'vba-helpers.d.ts'), 'utf8');
		expect(dts).toMatch(/export \{[^}]*\bLong\b/);
		expect(dts).not.toContain('function IntDiv');
		expect(readFileSync(join(out, 'Counter.ts'), 'utf8')).toContain('export class Counter');
		expect(readFileSync(join(out, 'Sums.ts'), 'utf8')).toContain('export function Add');
		const back = await run('reverse', out, '--out', join(out, 'vba'));
		expect(back.code).toBe(0);
		expect(readFileSync(join(out, 'vba', 'Counter.cls'), 'latin1')).toContain('VERSION 1.0 CLASS');

		writeFileSync(
			join(src, 'Odd.ts'),
			'export function f(): void {\n\tfor (const k in {}) {}\n}\n',
		);
		const bad = await run('reverse', join(src, 'Odd.ts'));
		expect(bad.code).toBe(1);
		expect(bad.err).toMatch(/^Odd\.ts:2:\d+: error subset: /m);
	});

	it('compiles a folder into one standalone program.js', async () => {
		const src = tempDir();
		writeFileSync(join(src, 'Sums.bas'), MODULE);
		const r = await run('compile', src, '--out', src);
		expect(r.code).toBe(0);
		const code = readFileSync(join(src, 'program.js'), 'utf8');
		expect(code).toContain('export function createProgram(');
		expect(code).not.toMatch(/^import /m);
	});

	it('needs --out for more than one module', async () => {
		const src = tempDir();
		writeFileSync(join(src, 'A.bas'), MODULE);
		writeFileSync(join(src, 'B.bas'), MODULE.replace('Sums', 'B'));
		expect((await run('translate', src)).code).toBe(2);
	});
});
