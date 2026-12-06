// Regression tests for the CLI writing where a module name points: names from `Attribute VB_Name`
// or a `// @vba` pragma never leave the output folder or reach a device, and `compile` can name
// the host objects a program uses.
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseArgs, UsageError } from './args';
import { outputPath, UnsafePathError, vbaModuleName, writeText } from './files';
import { runCli } from './run';

const dirs: string[] = [];
const tempDir = (): string => {
	const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-cli-safety-'));
	dirs.push(dir);
	return dir;
};
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<{ code: number; err: string }> {
	let err = '';
	const code = await runCli(argv, { stdout: () => {}, stderr: (t) => (err += t) });
	return { code, err };
}

describe('output paths', () => {
	it('allows only plain file names directly in the output folder', () => {
		const dir = tempDir();
		expect(outputPath(dir, 'Module1.ts')).toBe(join(dir, 'Module1.ts'));
		for (const name of ['../x.ts', '..\\x.ts', 'a/b.ts', 'NUL.ts', 'com1.bas', '..', '', 'a\nb.ts'])
			expect(() => outputPath(dir, name)).toThrow(UnsafePathError);
	});

	it('never writes through a link in the output folder', () => {
		const dir = tempDir();
		const out = join(dir, 'out');
		mkdirSync(out);
		const victim = join(dir, 'victim.txt');
		writeFileSync(victim, 'keep');
		try {
			symlinkSync(victim, join(out, 'M.ts'), 'file');
		} catch {
			return; // this machine may not create links (Windows without developer mode)
		}
		expect(() => writeText(out, 'M.ts', 'overwritten', false)).toThrow(UnsafePathError);
		expect(readFileSync(victim, 'utf8')).toBe('keep');
		writeText(out, 'N.ts', 'fresh', false);
		expect(readFileSync(join(out, 'N.ts'), 'utf8')).toBe('fresh');
		expect(readdirSync(out).sort()).toEqual(['M.ts', 'N.ts']);
	});

	it('reads Attribute VB_Name from one line only', () => {
		expect(vbaModuleName('x/A.bas', 'Attribute VB_Name = "B"\r\n')).toBe('B');
		expect(vbaModuleName('x/A.bas', 'Attribute VB_Name =\r\n"B\r\nC"\r\n')).toBe('A');
	});

	it('writes nothing outside --out for a hostile VB_Name or pragma', async () => {
		const root = tempDir();
		const src = join(root, 'src');
		const out = join(root, 'out');
		mkdirSync(src);
		writeFileSync(
			join(src, 'a.bas'),
			'Attribute VB_Name = "..\\..\\escaped"\r\nSub Main()\r\nEnd Sub\r\n',
		);
		writeFileSync(join(src, 'b.bas'), 'Attribute VB_Name = "NUL"\r\nSub Main()\r\nEnd Sub\r\n');
		const t = await run('translate', src, '--out', out);
		expect(t.code).toBe(1);
		expect(existsSync(join(root, 'escaped.ts'))).toBe(false);
		expect(readdirSync(root).sort()).toEqual(['out', 'src']);

		writeFileSync(
			join(src, 'c.ts'),
			'// @vba Attribute VB_Name = "../escaped"\nexport function Main() {}\n',
		);
		const r = await run('reverse', join(src, 'c.ts'), '--out', out);
		expect(r.code).toBe(1);
		expect(readdirSync(root).sort()).toEqual(['out', 'src']);
	});
});

describe('compile --global', () => {
	it('reads repeated host object names', () => {
		expect(
			parseArgs(['compile', 'a.bas', '--global', 'Sheet1', '--global=Application']).globals,
		).toEqual(['Sheet1', 'Application']);
		expect(() => parseArgs(['compile', 'a.bas', '--global', 'a;b'])).toThrow(UsageError);
		expect(() => parseArgs(['translate', 'a.bas', '--global', 'A'])).toThrow(UsageError);
	});

	it('compiles a program that names a host object', async () => {
		const src = tempDir();
		writeFileSync(join(src, 'M.bas'), 'Sub Main()\r\n    Debug.Print Sheet1.Name\r\nEnd Sub\r\n');
		const r = await run('compile', src, '--out', src, '--global', 'Sheet1');
		expect(r.err).toBe('');
		expect(r.code).toBe(0);
		const mod = await import(pathToFileURL(join(src, 'program.js')).href);
		const printed: string[] = [];
		const sheet = mod.hostClass({
			name: 'Worksheet',
			members: { Name: { get: () => mod.vStr('Data') } },
		})(null);
		const program = mod.createProgram({
			globals: { Sheet1: sheet },
			session: { debug: { print: (line: string) => printed.push(line) } },
		});
		const result = await program.run('Main');
		expect(result.status).toBe('completed');
		expect(printed.map((l) => l.trim())).toEqual(['Data']);
	});
});
