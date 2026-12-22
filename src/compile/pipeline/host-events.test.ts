import { expect, it } from 'vitest';
import { EMPTY, hostClass, vLng } from 'vba-interpreter/runtime';
import type { HostEvent } from '../rt/host-options';
import { compileProgram } from './compile';

function workbook(handler: string, count = 1, maxSteps = 5000) {
	const printed: string[] = [];
	const events: HostEvent[] = [];
	let edits = 0;
	const sheet = hostClass<null>({
		name: 'Worksheet',
		members: {
			Edit: {
				call: async () => {
					for (let i = 0; i < count; i++)
						events.push({ module: 'sheet1', event: 'Change', args: [vLng(++edits)] });
					return EMPTY;
				},
			},
		},
	})(null);
	const program = compileProgram({
		modules: [
			{
				name: 'Module1',
				kind: 'standard',
				source: 'Sub Main()\r\nOn Error Resume Next\r\nHost.Edit\r\nDebug.Print "after"\r\nEnd Sub',
			},
			{
				name: 'Sheet1',
				kind: 'document',
				source: 'Private Sub Worksheet_Change(ByVal n As Long)\r\n' + handler + '\r\nEnd Sub',
			},
		],
		globals: { Host: sheet },
		documentObjects: { Sheet1: sheet },
		session: { debug: { print: (line) => printed.push(line.trim()) } },
		takeHostEvents: () => events.splice(0),
		limits: { maxCallDepth: 8, maxSteps },
	});
	return { program, printed };
}

it('delivers queued document events in the same run before the caller continues', async () => {
	const { program, printed } = workbook(
		'Debug.Print n\r\nIf n = 1 Then Host.Edit\r\nDebug.Print "done"',
	);
	expect(await program.run('Main')).toMatchObject({ ok: true });
	expect(printed).toEqual(['1', '2', 'done', 'done', 'after']);
});

it('keeps a host event handler failure outside the caller error handler', async () => {
	const { program, printed } = workbook('Err.Raise 5');
	expect(await program.run('Main')).toMatchObject({ ok: false, error: { number: 5 } });
	expect(printed).toEqual([]);
});

it('bounds recursive notifications by the current call depth', async () => {
	const { program } = workbook('Host.Edit');
	expect(await program.run('Main')).toMatchObject({ ok: false, error: { number: 28 } });
});

it('charges recursive handlers to the same statement budget', async () => {
	const { program } = workbook('Host.Edit', 1, 4);
	expect(await program.run('Main')).toMatchObject({ ok: false, status: 'limit' });
});

it('rejects oversized batches before dispatch', async () => {
	const { program, printed } = workbook('Debug.Print n', 65);
	expect(await program.run('Main')).toMatchObject({ ok: true });
	expect(printed).toEqual(['after']);
});

function dialog(next: NonNullable<HostEvent['next']>, maxSteps = 10000, signal?: AbortSignal) {
	const events: HostEvent[] = [];
	const printed: string[] = [];
	const host = hostClass<null>({
		name: 'Panel',
		members: {
			Show: {
				call: async () => {
					events.push({ module: 'Prompt', event: 'Activate', args: [], next });
					return EMPTY;
				},
			},
		},
	})(null);
	const program = compileProgram({
		modules: [
			{
				name: 'Main',
				kind: 'standard',
				source: 'Sub Ask()\r\nDialog.Show\r\nDebug.Print "resumed"\r\nEnd Sub',
			},
			{
				name: 'Prompt',
				kind: 'document',
				source: 'Private Sub SaveButton_Click()\r\nDebug.Print "saved"\r\nEnd Sub',
			},
		],
		globals: { Dialog: host },
		documentObjects: { Prompt: host },
		takeHostEvents: () => events.splice(0),
		session: { debug: { print: (line) => printed.push(line.trim()) } },
		limits: { maxSteps },
		...(signal ? { signal } : {}),
	});
	return { program, printed };
}

it('continues an unhandled modal event with a control event and waits until dismissal', async () => {
	const { program, printed } = dialog(async () => ({
		module: 'Prompt',
		prefix: 'SaveButton',
		event: 'Click',
		args: [],
		next: async () => {
			printed.push('dismissed');
			return undefined;
		},
	}));
	expect(program.supportsHostEventContinuation).toBe(true);
	expect(await program.run('Ask')).toMatchObject({ ok: true });
	expect(printed).toEqual(['saved', 'dismissed', 'resumed']);
});

it.each([8, 10000])('bounds repeated events without handlers at %i steps', async (maxSteps) => {
	let calls = 0;
	const next = async (): Promise<HostEvent> => {
		calls++;
		return { module: 'Prompt', event: 'Idle', args: [], next };
	};
	const { program } = dialog(next, maxSteps);
	expect(await program.run('Ask')).toMatchObject({ status: 'limit' });
	expect(calls).toBeLessThanOrEqual(Math.min(maxSteps, 4096));
});

it('rejects a continuation that switches the bound module', async () => {
	const { program } = dialog(async () => ({ module: 'Main', event: 'Click', args: [] }));
	expect(await program.run('Ask')).toMatchObject({ ok: false, error: { number: 5 } });
});

it('cancels a pending interaction without resuming the caller', async () => {
	const controller = new AbortController();
	const { program, printed } = dialog(
		() =>
			new Promise(() => {
				queueMicrotask(() => controller.abort());
			}),
		100,
		controller.signal,
	);
	expect(await program.run('Ask')).toMatchObject({ status: 'cancel' });
	expect(printed).toEqual([]);
});
