import { refsOf } from 'vba-interpreter/exec';
import { hostClass, vLng, vStr } from 'vba-interpreter/runtime';
import { describe, expect, it } from 'vitest';
import { compileProgram } from './compile';

const std = (name: string, source: string) => ({ name, kind: 'standard' as const, source });

describe('the executor contract', () => {
	it('blocks only the procedures that reach a module with compile errors', async () => {
		const out: string[] = [];
		const p = compileProgram({
			modules: [
				std('Good', 'Sub Alone()\nDebug.Print "ran"\nEnd Sub\nSub UsesBad()\nBroken\nEnd Sub'),
				std('Bad', 'Sub Broken()\nx = \nEnd Sub'),
			],
			session: { debug: { print: (l: string) => out.push(l) } as never },
		});
		const can = Object.fromEntries(p.procedures().map((x) => [x.name, x.canRun]));
		expect(can).toMatchObject({ Alone: true, UsesBad: false, Broken: false });
		expect(await p.run('Alone')).toMatchObject({ status: 'completed', ok: true });
		expect(out).toEqual(['ran']);
		const blocked = await p.run('UsesBad');
		expect(blocked).toMatchObject({
			status: 'compile',
			ok: false,
			error: { number: 0, module: 'Bad' },
		});
	});

	it('reports a runtime error with its procedure, line, column and stack', async () => {
		const p = compileProgram({
			modules: [std('M', 'Sub Main()\n  Dim a(1) As Long\n  a(5) = 1\nEnd Sub')],
		});
		const r = await p.run('Main');
		expect(r).toMatchObject({
			status: 'runtime',
			error: { number: 9, module: 'M', procedure: 'Main', line: 3, column: 3 },
		});
		expect(r.error?.stack?.[0]).toMatchObject({ module: 'M', procedure: 'Main', line: 3 });
	});

	it('queues a run started while another waits on its host, and reports isRunning', async () => {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((r) => {
			release = r;
		});
		const host = hostClass({
			name: 'Host',
			members: { Wait: { get: () => gate.then(() => vLng(1)) } },
		})({});
		const out: string[] = [];
		const p = compileProgram({
			modules: [
				std(
					'M',
					'Dim n As Long\nSub A()\nn = 1\nDebug.Print Host.Wait; n\nEnd Sub\nSub B()\nn = 2\nEnd Sub',
				),
			],
			globals: { Host: host },
			session: { debug: { print: (l: string) => out.push(l) } as never },
		});
		const a = p.run('A');
		const b = p.run('B');
		await Promise.resolve();
		expect(p.isRunning).toBe(true);
		release();
		await Promise.all([a, b]);
		// B waited for A, so A still saw its own n.
		expect(out).toEqual([' 1  1 ']);
		expect(p.isRunning).toBe(false);
	});

	it('resets module state', async () => {
		const out: string[] = [];
		const p = compileProgram({
			modules: [std('M', 'Dim n As Long\nSub Bump()\nn = n + 1\nDebug.Print n\nEnd Sub')],
			session: { debug: { print: (l: string) => out.push(l) } as never },
		});
		await p.run('Bump');
		await p.run('Bump');
		await p.reset();
		await p.run('Bump');
		expect(out).toEqual([' 1 ', ' 2 ', ' 1 ']);
	});

	it('passes event arguments by reference with refsOf', async () => {
		const wb = hostClass({ name: 'Workbook', members: { Name: { get: () => vStr('b') } } })({});
		const p = compileProgram({
			modules: [
				{
					name: 'ThisWorkbook',
					kind: 'document',
					source: 'Private Sub Workbook_BeforeClose(Cancel As Boolean)\nCancel = True\nEnd Sub',
				},
			],
			documentObjects: { ThisWorkbook: wb },
		});
		const refs = refsOf([{ vt: 11, v: false }]);
		const r = await p.fireEvent('ThisWorkbook', 'BeforeClose', refs);
		expect(r.ok).toBe(true);
		expect(refs[0]?.get()).toEqual({ vt: 11, v: true });
	});

	it('keeps call depth exact across interleaved async runs', async () => {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((r) => {
			release = r;
		});
		const host = hostClass({
			name: 'Host',
			members: { Wait: { get: () => gate.then(() => vLng(1)) } },
		})({});
		const src = [
			'Function Down(n As Long) As Long',
			'If n > 0 Then Down = Down(n - 1) + Host.Wait Else Down = 0',
			'End Function',
			'Function Deep(n As Long) As Long',
			'If n > 0 Then Deep = Deep(n - 1) + 1 Else Deep = 0',
			'End Function',
		].join('\n');
		const p = compileProgram({
			modules: [std('M', src)],
			globals: { Host: host },
			limits: { maxCallDepth: 30 },
		});
		// Two activations of Down wait on the host at depth 10 while Deep queues behind them.
		const a = p.run('Down', [vLng(10)]);
		const b = p.run('Down', [vLng(10)]);
		const c = p.run('Deep', [vLng(25)]);
		release();
		expect((await a).value).toEqual(vLng(10));
		expect((await b).value).toEqual(vLng(10));
		expect((await c).value).toEqual(vLng(25));
		// No depth leaked: 28 still comes at the configured depth, not earlier.
		expect((await p.run('Deep', [vLng(28)])).value).toEqual(vLng(28));
		expect(await p.run('Deep', [vLng(40)])).toMatchObject({
			status: 'runtime',
			error: { number: 28 },
		});
	});

	it('charges big string operations against the time limit', async () => {
		const src = [
			'Sub Big()',
			'Dim s As String, i As Long',
			'For i = 1 To 1000000',
			'  s = Replace(Space(2000000), " ", "ab")',
			'Next',
			'End Sub',
		].join('\n');
		const p = compileProgram({ modules: [std('M', src)], limits: { maxMillis: 100 } });
		const t0 = Date.now();
		const r = await p.run('Big');
		expect(r).toMatchObject({ status: 'limit', ok: false });
		// A handful of iterations at most: the clock is read after each charged operation.
		expect(Date.now() - t0).toBeLessThan(2000);
		expect(r.steps).toBeLessThan(1000);
	});
});
