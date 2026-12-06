import { describe, expect, it } from 'vitest';
import { runVba } from '../test-support/run-vba';

describe('execution bounds', () => {
	it('stops an endless loop at maxSteps', async () => {
		const r = await runVba('Sub Main()\nDo\nLoop\nEnd Sub', 'Main', {
			limits: { maxSteps: 100_000 },
		});
		expect(r.result).toMatchObject({ ok: false, aborted: 'limit' });
	});

	it('stops an endless GoTo loop at maxSteps', async () => {
		const r = await runVba('Sub Main()\nTop:\nGoTo Top\nEnd Sub', 'Main', {
			limits: { maxSteps: 100_000 },
		});
		expect(r.result).toMatchObject({ ok: false, aborted: 'limit' });
	});

	it('stops a long loop at maxMillis', async () => {
		const src = 'Sub Main()\nDim i As Long\nDo\ni = (i + 1) Mod 1000\nLoop\nEnd Sub';
		const t0 = Date.now();
		const r = await runVba(src, 'Main', { limits: { maxSteps: 1e12, maxMillis: 50 } });
		expect(r.result).toMatchObject({ ok: false, aborted: 'limit' });
		expect(Date.now() - t0).toBeLessThan(5_000);
	});

	it('stops runaway recursion at maxCallDepth', async () => {
		const src =
			'Function F(n As Long) As Long\nF = F(n + 1)\nEnd Function\nSub Main()\nDebug.Print F(0)\nEnd Sub';
		const r = await runVba(src, 'Main', { limits: { maxCallDepth: 200 } });
		expect(r.result.ok).toBe(false);
		expect(r.result.error?.number).toBe(28);
	});

	it('lets On Error trap the depth error and keeps the depth count right', async () => {
		const src = `Function F(n As Long) As Long
F = F(n + 1)
End Function
Sub Main()
Dim i As Long
For i = 1 To 3
  On Error Resume Next
  Debug.Print F(0);
  Debug.Print Err.Number
  Err.Clear
Next
End Sub`;
		const r = await runVba(src, 'Main', { limits: { maxCallDepth: 100 } });
		expect(r.result.ok).toBe(true);
		expect(r.output.filter((l) => l.includes('28'))).toHaveLength(3);
	});

	it('cancels a waiting macro through the AbortSignal', async () => {
		const abort = new AbortController();
		const ui = {
			msgBox: () =>
				new Promise<number>((resolve) => {
					abort.abort();
					setTimeout(() => resolve(1), 5);
				}),
			inputBox: async () => null,
		};
		const src = 'Sub Main()\nDim i As Long\nMsgBox "x"\nDo\ni = i + 1\nLoop\nEnd Sub';
		const r = await runVba(src, 'Main', {
			session: { ui },
			signal: abort.signal,
			limits: { maxSteps: 1e12 },
		});
		expect(r.result).toMatchObject({ ok: false, aborted: 'cancel' });
	});

	it('refuses an allocation over the array limit', async () => {
		const src = 'Sub Main()\nDim a() As Long\nReDim a(1 To 2000000000)\nEnd Sub';
		const r = await runVba(src);
		expect(r.result.ok).toBe(false);
		expect([7, 6, 9]).toContain(r.result.error?.number);
	});

	it('refuses string growth over the string limit', async () => {
		const src = 'Sub Main()\nDim s As String\ns = "x"\nDo\ns = s & s\nLoop\nEnd Sub';
		const r = await runVba(src, 'Main', { limits: { maxSteps: 1e9 } });
		expect(r.result.ok).toBe(false);
		expect([7, 14]).toContain(r.result.error?.number);
	});
});
