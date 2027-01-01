import { execFileSync } from 'node:child_process';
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
		expect(
			parseArgs(['translate', 'a.bas', '--out', 'o', '--camel-case', '--async']),
		).toMatchObject({
			command: 'translate',
			inputs: ['a.bas'],
			out: 'o',
			camelCase: true,
			async: true,
		});
		expect(parseArgs(['reverse', 'a.ts', '--helpers=./h'])).toMatchObject({ helpers: './h' });
		expect(parseArgs(['translate', 'a.bas', '--exact-numbers', 'string'])).toMatchObject({
			exactNumbers: 'string',
		});
		expect(() => parseArgs(['translate', 'a.bas', '--exact-numbers=float'])).toThrow(/bigint/);
		expect(() => parseArgs(['compile', 'a.bas', '--exact-numbers=bigint'])).toThrow(/compile/);
		expect(parseArgs([]).command).toBe('help');
	});

	it('rejects a bad command line', async () => {
		expect((await run('frob')).code).toBe(2);
		expect((await run('translate')).code).toBe(2);
		expect((await run('reverse', 'a.ts', '--host', 'x')).code).toBe(2);
		expect((await run('compile', 'a.bas', '--camel-case')).code).toBe(2);
		expect((await run('reverse', 'a.ts', '--async')).code).toBe(2);
	});
});

describe('runCli', () => {
	it('prints a dependency-free module without requiring --out', async () => {
		const dir = tempDir();
		const module = join(dir, 'Simple.bas');
		writeFileSync(module, 'Public Sub Main()\nEnd Sub\n');
		const ts = await run('translate', module);
		expect(ts.code).toBe(0);
		expect(ts.out).toContain('export function Main()');
		expect(ts.out).not.toMatch(/^import /m);
	});

	it('requires an explicit helper import to translate a module to standard output and back', async () => {
		const dir = tempDir();
		writeFileSync(join(dir, 'Sums.bas'), MODULE);
		const standalone = await run('translate', join(dir, 'Sums.bas'));
		expect(standalone).toMatchObject({ code: 2, out: '' });
		expect(standalone.err).toContain('--out <dir>');
		const ts = await run('translate', join(dir, 'Sums.bas'), '--import-helpers');
		expect(ts.code).toBe(0);
		expect(ts.out).toContain('export function Add(a: Long, b: Long): Long {');
		expect(ts.out).toContain("from 'vba-to-js/helpers'");
		writeFileSync(join(dir, 'Sums.ts'), ts.out);
		const vba = await run('reverse', join(dir, 'Sums.ts'));
		expect(vba.code).toBe(0);
		expect(vba.out).toContain('Public Function Add(ByVal a As Long, ByVal b As Long) As Long');
		expect(vba.out).toContain("' Adds two numbers.");
	});

	it('writes async functions with --async', async () => {
		const dir = tempDir();
		const module = join(dir, 'Ask.bas');
		writeFileSync(module, 'Public Sub Main()\nMsgBox "Hi"\nEnd Sub\n');
		const ts = await run('translate', module, '--async', '--import-helpers');
		expect(ts.code).toBe(0);
		expect(ts.out).toContain('export async function Main(): Promise<void> {');
		expect(ts.out).toContain("await MsgBoxAsync('Hi');");
	});

	it('reads and writes VBA in the code page of Windows', async () => {
		const src = tempDir();
		const out = tempDir();
		const text = (b: string): string =>
			`Public Function F() As String\r\n    F = "${b}"\r\nEnd Function\r\n`;
		writeFileSync(join(src, 'A.bas'), Buffer.from(text('\x80 \x93\xe9\x94'), 'latin1'));
		expect((await run('translate', src, '--out', out)).code).toBe(0);
		expect(readFileSync(join(out, 'A.ts'), 'utf8')).toContain('€ “é”');
		const back = await run('reverse', out, '--out', join(out, 'vba'));
		expect(back.err).toBe('');
		expect(readFileSync(join(out, 'vba', 'A.bas'), 'latin1')).toContain('"\x80 \x93\xe9\x94"');
		const polish = await run('translate', src, '--out', out, '--code-page', '1250');
		expect(polish.code).toBe(0);
		expect((await run('translate', src, '--out', out, '--code-page=x1')).code).toBe(2);
	});

	it('writes any text of TypeScript into a module of the code page', async () => {
		const src = tempDir();
		writeFileSync(
			join(src, 'B.ts'),
			"// a → b\nexport const f = (): string => 'é → ' + 'Привет';\n",
		);
		const r = await run('reverse', src, '--out', src);
		expect(r.err).not.toContain('UTF-8');
		const vba = readFileSync(join(src, 'B.bas'), 'latin1');
		expect(vba).toContain("' a ? b");
		expect(vba).toContain('"é " & ChrW(8594) & " "');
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

		writeFileSync(join(src, 'Odd.ts'), 'export function f(s: string): void {\n\teval(s);\n}\n');
		const bad = await run('reverse', join(src, 'Odd.ts'));
		expect(bad.code).toBe(1);
		expect(bad.err).toMatch(
			/^Odd\.ts:2:\d+: error subset: eval has a VBA form for a constant text/m,
		);
	});

	it('translates an exported form and back to a .frm', async () => {
		const src = tempDir();
		const out = tempDir();
		writeFileSync(
			join(src, 'Dialog.frm'),
			'VERSION 5.00\r\nBegin {C62A69F0-16DC-11CE-9E98-00AA00574A4F} Dialog \r\n   Caption         =   "Ask"\r\nEnd\r\nAttribute VB_Name = "Dialog"\r\nPrivate Sub OK_Click()\r\n    Me.Hide\r\nEnd Sub\r\n',
		);
		expect((await run('translate', src, '--out', out)).code).toBe(0);
		expect(readFileSync(join(out, 'Dialog.ts'), 'utf8')).toContain('class Dialog extends VbForm');
		const back = await run('reverse', out, '--out', join(out, 'vba'));
		expect(back.code).toBe(0);
		const form = readFileSync(join(out, 'vba', 'Dialog.frm'), 'latin1');
		expect(form).toContain('Private Sub OK_Click()');
		expect(form).not.toContain('VERSION 1.0 CLASS');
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

	it('runs emitted TypeScript and compiled JavaScript without a package installation', async () => {
		const inputs = tempDir();
		const output = tempDir();
		const program = join(inputs, 'Strings.bas');
		writeFileSync(
			program,
			`Attribute VB_Name = "Strings"
Public Function Label() As String
    Label = UCase("inlined")
End Function
`,
		);
		expect((await run('translate', program, '--out', output)).code).toBe(0);
		expect((await run('compile', program, '--out', output)).code).toBe(0);
		const translated = readFileSync(join(output, 'Strings.ts'), 'utf8');
		expect(translated).toContain("from './vba-helpers.js'");
		expect(readFileSync(join(output, 'vba-helpers.js'), 'utf8')).not.toMatch(/^import /m);
		expect(readFileSync(join(output, 'program.js'), 'utf8')).not.toMatch(/^import /m);
		const entry = join(output, 'verify.mjs');
		writeFileSync(
			entry,
			`import { Label } from './Strings.ts';
import { createProgram, toStr } from './program.js';
const result = await createProgram().run('Strings.Label');
if (!result.ok || !result.value) throw new Error(JSON.stringify(result));
console.log(Label(), toStr(result.value));
`,
		);
		expect(
			execFileSync(process.execPath, ['--experimental-strip-types', entry], {
				cwd: output,
				encoding: 'utf8',
			}).trim(),
		).toBe('INLINED INLINED');
	});

	it('needs --out for more than one module', async () => {
		const src = tempDir();
		writeFileSync(join(src, 'A.bas'), MODULE);
		writeFileSync(join(src, 'B.bas'), MODULE.replace('Sums', 'B'));
		expect((await run('translate', src, '--import-helpers')).code).toBe(2);
	});
});
