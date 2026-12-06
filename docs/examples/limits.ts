import type { VbaRunResult } from 'vba-interpreter';
import { vLng } from 'vba-interpreter/runtime';
import { compileProgram } from 'vba-to-js';

const source = [
	'Sub Forever()',
	'    Do: Loop',
	'End Sub',
	'Sub Deep(ByVal n As Long)',
	'    Deep n + 1',
	'End Sub',
	'Sub Trapped()',
	'    On Error Resume Next',
	'    Do: Loop',
	'End Sub',
].join('\r\n');
const modules = [{ name: 'Module1', kind: 'standard' as const, source }];

const summary = (r: VbaRunResult) =>
	`${r.status}: ${r.message ?? `error ${r.error?.number}, ${r.error?.description}`}`;

// The generated code counts a step at every procedure entry and loop back-edge.
const program = compileProgram({ modules, limits: { maxSteps: 100_000, maxCallDepth: 200 } });
console.log(summary(await program.run('Forever')));
// Recursion stops with error 28 at maxCallDepth, as in VBA.
console.log(summary(await program.run('Deep', [vLng(1)])));
// A limit is never trappable: On Error cannot keep a runaway macro alive.
console.log(summary(await program.run('Trapped')));

// maxMillis bounds the wall-clock time of one run. Compiled loops are fast: this one would
// reach the default 50 million steps before 50 ms, so the step limit is lifted here.
const timed = compileProgram({
	modules,
	limits: { maxMillis: 50, maxSteps: Number.MAX_SAFE_INTEGER },
});
console.log(summary(await timed.run('Forever')));

// Cancellation: isCancelled is read at the same checks as the clock, so a controller on another
// thread can stop even a loop that never waits (here a flag in shared memory, as a page sets it
// for a Worker). An AbortSignal works too, but a timer on the same thread cannot fire while a
// synchronous loop runs: stop runaway code in a Worker.
const flags = new Int32Array(new SharedArrayBuffer(4));
const stoppable = compileProgram({ modules, isCancelled: () => Atomics.load(flags, 0) !== 0 });
Atomics.store(flags, 0, 1);
console.log(summary(await stoppable.run('Forever')));
