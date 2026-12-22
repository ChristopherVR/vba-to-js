// The interpreter runs a few callbacks (an `As New` element, a default member the library reads)
// where it cannot wait, so a pause there is `synchronous` or deferred to the caller, and an
// asynchronous command fails. In a debug build every procedure can wait: the same programs pause in
// place, whatever `deferSynchronous` says.
import { describe, expect, it } from 'vitest';
import { vLng } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions, type DebugPause } from '../index';

const creation: CompileOptions['modules'] = [
	{
		name: 'Code',
		kind: 'standard',
		source:
			'Function Main() As Long\n Dim items(1) As New Tracker\n Main=items(1).Count\nEnd Function',
	},
	{
		name: 'Tracker',
		kind: 'class',
		source: 'Public Count As Long\nPrivate Sub Class_Initialize()\n Count=4\nEnd Sub',
	},
];

describe('object initialisation inside an expression', () => {
	it.each([
		['a synchronous command', undefined, false],
		['an asynchronous command', undefined, true],
		['an asynchronous command and deferSynchronous', true, true],
	] as const)('pauses in place for %s', async (_, deferSynchronous, later) => {
		const seen: DebugPause[] = [];
		const p = compileProgram({
			modules: creation,
			debugger: {
				breakpoints: [{ module: 'Tracker', line: 3 }],
				...(deferSynchronous ? { deferSynchronous } : {}),
				onPause: (data) => {
					seen.push(data);
					return later
						? new Promise((resolve) => setTimeout(() => resolve('stepOut'), 1))
						: 'stepOut';
				},
			},
		});
		expect(await p.run('Main')).toMatchObject({ value: vLng(4) });
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({ reason: 'breakpoint' });
		expect(seen[0]).not.toHaveProperty('synchronous');
		expect(seen[0]).not.toHaveProperty('deferredFrom');
		expect(seen[0]?.stack.map((f) => f.procedure)).toEqual(['Class_Initialize', 'Main']);
	});
});
