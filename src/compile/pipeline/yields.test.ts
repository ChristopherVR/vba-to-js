// A macro that computes without waiting on its host lets timers on the same thread run when the
// host gave a `signal`: a Stop button works, and other callers get their turn.
import { expect, it } from 'vitest';
import { compileProgram, type CompileOptions } from './compile';

const program = (source: string, options: Partial<CompileOptions> = {}) =>
	compileProgram({ modules: [{ name: 'M', kind: 'standard', source }], ...options });

const LOOP = 'Sub Main()\nDim i As Long\nDo\ni = (i + 1) Mod 1000\nLoop\nEnd Sub';

it('lets a timer abort a loop that never waits', async () => {
	const stop = new AbortController();
	const p = program(LOOP, { signal: stop.signal, limits: { maxSteps: 1e12, maxMillis: 20_000 } });
	const timer = setTimeout(() => stop.abort(), 20);
	const started = Date.now();
	expect(await p.run('Main')).toMatchObject({ ok: false, status: 'cancel' });
	expect(Date.now() - started).toBeLessThan(10_000);
	clearTimeout(timer);
	p.dispose();
});

it('lets a timer abort recursion and backward jumps', async () => {
	for (const source of [
		'Function F(n)\nIf n > 0 Then F n - 1: F n - 1\nEnd Function\nSub Main()\nF 60\nEnd Sub',
		'Sub Main()\nagain:\nGoTo again\nEnd Sub',
	]) {
		const stop = new AbortController();
		const p = program(source, {
			signal: stop.signal,
			limits: { maxSteps: 1e12, maxMillis: 20_000 },
		});
		setTimeout(() => stop.abort(), 20);
		expect(await p.run('Main')).toMatchObject({ ok: false, status: 'cancel' });
		p.dispose();
	}
});

it('keeps the results of loops that yield', async () => {
	const source = `Function Sum(ByVal n As Long) As Double
Dim i As Long
For i = 1 To n
Sum = Sum + i
Next
End Function
Function Main() As Double
Main = Sum(1000) + Sum(10)
End Function`;
	const p = program(source, { yields: true });
	expect((await p.run('Main')).value).toMatchObject({ v: 500_555 });
	p.dispose();
});
