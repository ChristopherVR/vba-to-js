// `compile --global-object`: an Office macro names members of its application directly.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { parseArgs, UsageError } from './args';
import { runCli } from './run';

const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-global-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function run(...argv: string[]): Promise<{ code: number; err: string }> {
	let err = '';
	const code = await runCli(argv, { stdout: () => undefined, stderr: (t) => (err += t) });
	return { code, err };
}

const MACRO = `Option Explicit
Sub Main()
    Dim last As Long
    last = Cells(Rows.Count, 1).End(xlUp).Row
    Debug.Print last & Application.Name
    Range("A1").Value = 5
    Calculate
End Sub
Sub Typo()
    Debug.Print lsat
End Sub
`.replaceAll('\n', '\r\n');

it('looks names up on the object given when the program runs', async () => {
	writeFileSync(join(dir, 'M.bas'), MACRO);
	const refused = await run('compile', join(dir, 'M.bas'), '--out', dir);
	expect(refused.code).toBe(1);
	expect(refused.err).toContain('Variable not defined: xlUp');
	expect(refused.err).toContain('give --global-object');

	expect(await run('compile', join(dir, 'M.bas'), '--out', dir, '--global-object')).toEqual({
		code: 0,
		err: '',
	});
	const mod = await import(pathToFileURL(join(dir, 'program.js')).href);
	const log: string[] = [];
	const { hostClass, vLng, vObj, vStr, toStr } = mod;
	const row = hostClass({ name: 'Range', members: { Row: { get: () => vLng(12) } } })(null);
	const cell = hostClass({
		name: 'Range',
		members: {
			Count: { get: () => vLng(100) },
			End: { call: (_: unknown, [d]: unknown[]) => (log.push(`End ${toStr(d)}`), vObj(row)) },
			Value: { let: (_: unknown, __: unknown, v: unknown) => void log.push(`Value ${toStr(v)}`) },
		},
	})(null);
	const app: unknown = hostClass({
		name: 'Application',
		members: {
			Name: { get: () => vStr('Sheets') },
			Application: { get: () => vObj(app) },
			xlUp: { get: () => vLng(-4162) },
			Rows: { get: () => vObj(cell) },
			Cells: { get: () => vObj(cell) },
			Range: { get: () => vObj(cell) },
			Calculate: { call: () => (log.push('Calculate'), mod.EMPTY) },
		},
	})(null);
	const program = mod.createProgram({
		globalObject: app,
		session: { debug: { print: (line: string) => log.push(line) } },
	});
	const result = await program.run('Main');
	expect(result.error).toBeUndefined();
	expect(log).toEqual(['End -4162', '12Sheets', 'Value 5', 'Calculate']);
	expect((await program.run('Typo')).error?.number).toBe(438);
});

it('belongs to compile', () => {
	expect(parseArgs(['compile', 'a.bas', '--global-object']).globalObject).toBe(true);
	expect(() => parseArgs(['translate', 'a.bas', '--global-object'])).toThrow(UsageError);
});
