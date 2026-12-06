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

function run(...argv: string[]): { code: number; out: string; err: string } {
	let out = '';
	let err = '';
	const code = runCli(argv, { stdout: (t) => (out += t), stderr: (t) => (err += t) });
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

	it('rejects a bad command line', () => {
		expect(run('frob').code).toBe(2);
		expect(run('translate').code).toBe(2);
		expect(run('reverse', 'a.ts', '--host', 'x').code).toBe(2);
	});
});

describe('runCli', () => {
	it('translates a module to standard output and back', () => {
		const dir = tempDir();
		writeFileSync(join(dir, 'Sums.bas'), MODULE);
		const ts = run('translate', join(dir, 'Sums.bas'));
		expect(ts.code).toBe(0);
		expect(ts.out).toContain('export function Add(a: Long, b: Long): Long {');
		writeFileSync(join(dir, 'Sums.ts'), ts.out);
		const vba = run('reverse', join(dir, 'Sums.ts'));
		expect(vba.code).toBe(0);
		expect(vba.out).toContain('Public Function Add(ByVal a As Long, ByVal b As Long) As Long');
		expect(vba.out).toContain("' Adds two numbers.");
	});

	it('translates a folder into --out and reports diagnostics with their position', () => {
		const src = tempDir();
		const out = tempDir();
		writeFileSync(join(src, 'Sums.bas'), MODULE);
		writeFileSync(
			join(src, 'Counter.cls'),
			'VERSION 1.0 CLASS\r\nBEGIN\r\n  MultiUse = -1\r\nEND\r\nAttribute VB_Name = "Counter"\r\nPrivate mCount As Long\r\nPublic Sub Bump()\r\n    mCount = mCount + 1\r\nEnd Sub\r\n',
		);
		const r = run('translate', src, '--out', out);
		expect(r.code).toBe(0);
		expect(readFileSync(join(out, 'Counter.ts'), 'utf8')).toContain('export class Counter');
		expect(readFileSync(join(out, 'Sums.ts'), 'utf8')).toContain('export function Add');
		const back = run('reverse', out, '--out', join(out, 'vba'));
		expect(back.code).toBe(0);
		expect(readFileSync(join(out, 'vba', 'Counter.cls'), 'latin1')).toContain('VERSION 1.0 CLASS');

		writeFileSync(
			join(src, 'Odd.ts'),
			'export function f(): void {\n\tfor (const k in {}) {}\n}\n',
		);
		const bad = run('reverse', join(src, 'Odd.ts'));
		expect(bad.code).toBe(1);
		expect(bad.err).toMatch(/^Odd\.ts:2:\d+: error subset: /m);
	});

	it('needs --out for more than one module', () => {
		const src = tempDir();
		writeFileSync(join(src, 'A.bas'), MODULE);
		writeFileSync(join(src, 'B.bas'), MODULE.replace('Sums', 'B'));
		expect(run('translate', src).code).toBe(2);
	});
});
