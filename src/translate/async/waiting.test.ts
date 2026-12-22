// Programs in which objects, and the default members that wait for the host, travel through every
// place a value can be kept in (`waiting.txt`). They print what compiled code prints, and their
// translation goes back to VBA that prints the same.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runVba } from '../../compile/test-support/run-vba';
import type { VbaModuleInput } from '../../front/project';
import { reverseModules } from '../../reverse/index';
import { translateModules } from '../index';
import { outcome, parsePrograms } from '../test-support/programs';
import { translateAndRun } from '../test-support/run';

const PROGRAMS = parsePrograms(
	readFileSync(new URL('./waiting.txt', import.meta.url), 'utf8').replace(/\r/g, ''),
);

/** `Later(x)` gives `x` back: at once in VBA, after a turn of the event loop in the host. */
const LATER = `Function Later(ByVal x As Variant) As Variant
If IsObject(x) Then
Set Later = x
Else
Later = x
End If
End Function`;
const host = {
	Later: (x: unknown) => new Promise((done) => setTimeout(() => done(x))),
};
const hostGlobals = ['Later'];

const compiled = async (modules: readonly VbaModuleInput[]) => {
	const later = { name: 'Remote', kind: 'standard' as const, source: LATER };
	const run = await runVba([...modules, later]);
	return outcome(run.output, run.result.error);
};

describe.each(PROGRAMS.map((p) => [p.name, p] as const))('%s', (_name, p) => {
	const options = { async: true, hostGlobals };

	it('prints what compiled code prints', async () => {
		expect(await compiled(p.modules)).toBe(p.prints);
		const run = await translateAndRun(p.modules, 'M', 'Main', host, {}, options);
		expect(outcome(run.printed, run.error)).toBe(p.prints);
	});

	it('translates back to VBA that prints the same', async () => {
		const { modules } = translateModules(p.modules, options);
		const back = reverseModules(modules.map((m) => ({ fileName: m.fileName, source: m.code })));
		expect(
			await compiled(back.modules.map((m) => ({ name: m.name, kind: m.kind, source: m.code }))),
		).toBe(p.prints);
	});
});
