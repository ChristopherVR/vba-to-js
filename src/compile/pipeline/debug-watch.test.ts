import { describe, expect, it } from 'vitest';
import { compileProgram, type DebugInspector, type CompileOptions } from '../index';
import { hostClass, vLng } from 'vba-interpreter/runtime';

const SOURCE = `Private Type Point
 X As Long
 Y As String
End Type
Private total As Long
Const Limit = 9
Function Main(Optional start As Long = 2)
 Dim a(1 To 2, 1) As Integer, p As Point, box As New Box, v, s As String, lazy As New Collection
 a(2, 1) = 7: p.X = 3: p.Y = "why": Set v = box: box.Size = 4
 With p
  s = "stop"
 End With
 Main = s & total & p.X & box.Size
End Function
Function Twice(ByVal n As Long) As Long
 Twice = n * 2
End Function
Sub Halt(): End: End Sub
Sub Spin(): Do: Loop: End Sub`;

const BOX =
	'Public Size As Long\nPrivate hidden As String\nPublic Property Get Area() As Long\n Area = Size * Size\nEnd Property';

/** Runs Main, pausing on the statement inside the With block. */
async function paused(
	work: (inspector: DebugInspector) => unknown,
	options: Partial<CompileOptions> = {},
) {
	let pauses = 0;
	const program = compileProgram({
		modules: [
			{ name: 'M', kind: 'standard', source: SOURCE },
			{ name: 'Box', kind: 'class', source: BOX },
		],
		debugger: {
			breakpoints: [{ module: 'M', line: 11 }],
			onPause: async (_pause, inspector) => {
				pauses++;
				await work(inspector as DebugInspector);
				return 'continue' as const;
			},
		},
		...options,
	});
	return { result: await program.run('Main'), pauses };
}

describe('inspecting a paused run', () => {
	it('lists variables with one level of their contents, without running code', async () => {
		await paused((i) => {
			const seen = Object.fromEntries(i.variables().map((v) => [v.name, v]));
			expect(seen.start).toMatchObject({ vt: 3, value: 2, typeName: 'Long' });
			expect(seen.a).toMatchObject({ vt: 8194, typeName: 'Integer()', value: null });
			expect(seen.a?.members?.map((m) => `${m.name}=${m.value}`)).toEqual([
				'(1, 0)=0',
				'(2, 0)=0',
				'(1, 1)=0',
				'(2, 1)=7',
			]);
			expect(seen.p?.members?.map((m) => [m.name, m.value])).toEqual([
				['X', 3],
				['Y', 'why'],
			]);
			expect(seen.v).toMatchObject({
				vt: 9,
				typeName: 'Box',
				members: [{ name: 'Size', value: 4 }, { name: 'hidden' }],
			});
			expect(seen.lazy).toMatchObject({ typeName: 'Nothing' });
		});
	});

	it('evaluates expressions in the scope of the frame', async () => {
		await paused(async (i) => {
			const value = async (text: string) => {
				const r = await i.evaluate(text);
				return r.ok ? r.result.value : r;
			};
			expect(await value('start + Limit')).toBe(11);
			expect(await value('.Y & Left("abc", 2)')).toBe('whyab');
			expect(await value('Twice(a(2, 1))')).toBe(14);
			expect(await value('box.Area = 16 And v Is box')).toBe(true);
			expect(await i.evaluate('Array(1, 2)')).toMatchObject({
				ok: true,
				result: { typeName: 'Variant()', members: [{ value: 1 }, { value: 2 }] },
			});
		});
	});

	it('assigns to variables, elements, fields and objects', async () => {
		const { result } = await paused(async (i) => {
			for (const text of [
				'total = 5',
				'.X = 6',
				'box.Size = Twice(4)',
				'Set v = Nothing',
				'a(1, 1) = 2',
			])
				expect(await i.assign(text)).toMatchObject({ ok: true });
			expect(await i.evaluate('v Is Nothing And a(1, 1) = 2')).toMatchObject({
				result: { value: true },
			});
		});
		expect(result).toMatchObject({ value: { v: 'stop568' } });
	});

	it('answers errors without changing the run or its Err', async () => {
		const { result } = await paused(async (i) => {
			expect(await i.evaluate('nope')).toEqual({
				ok: false,
				message: 'Variable not defined: nope',
			});
			expect(await i.evaluate('1 +')).toMatchObject({ ok: false });
			expect(await i.evaluate('1: End')).toEqual({ ok: false, message: 'Syntax error' });
			expect(await i.evaluate('1\r\nEnd')).toEqual({ ok: false, message: 'Syntax error' });
			expect(await i.evaluate('x'.repeat(5000))).toEqual({
				ok: false,
				message: 'Line is too long',
			});
			expect(await i.evaluate('1 / 0')).toMatchObject({ ok: false, number: 11 });
			expect(await i.assign('start')).toMatchObject({ ok: false });
			expect(await i.assign('Limit = 3')).toMatchObject({ ok: false });
			expect(await i.evaluate('start', 5)).toMatchObject({ ok: false });
			expect(await i.evaluate('Err.Number')).toMatchObject({ result: { value: 0 } });
		});
		expect(result).toMatchObject({ value: { v: 'stop034' } });
	});

	it('does not pause inside an evaluation, and stops answering afterwards', async () => {
		let kept: DebugInspector | undefined;
		const { pauses } = await paused(async (i) => {
			kept = i;
			await i.evaluate('Main(3)');
		});
		expect(pauses).toBe(1);
		expect(await kept?.evaluate('1')).toMatchObject({ ok: false });
		expect(kept?.variables()).toEqual([]);
	});

	it('finishes evaluations nobody waited for before the command', async () => {
		const { result } = await paused((i) => void i.assign('total = 1'));
		expect(result).toMatchObject({ value: { v: 'stop134' } });
	});

	it('ends the run when an evaluation ends it or reaches a limit', async () => {
		const ended = await paused((i) => i.evaluate('Halted()'), {
			modules: [
				{ name: 'M', kind: 'standard', source: `${SOURCE}\nFunction Halted(): End: End Function` },
				{ name: 'Box', kind: 'class', source: BOX },
			],
		});
		expect(ended.result).toMatchObject({ status: 'end' });
		const spun = await paused((i) => i.evaluate('Spun()'), {
			limits: { maxSteps: 5000 },
			modules: [
				{
					name: 'M',
					kind: 'standard',
					source: `${SOURCE}\nFunction Spun(): Do: Loop: End Function`,
				},
				{ name: 'Box', kind: 'class', source: BOX },
			],
		});
		expect(spun.result).toMatchObject({ status: 'limit' });
	});

	it('bounds the evaluations of one pause', async () => {
		await paused(async (i) => {
			const all = await Promise.all(Array.from({ length: 1025 }, () => i.evaluate('1')));
			expect(all.filter((r) => !r.ok)).toHaveLength(1);
		});
	});

	it('bounds the members it lists', async () => {
		await paused(async (i) => {
			const r = await i.evaluate('Split(String(5000, ","), ",")');
			expect(r.ok && r.result.members).toHaveLength(100);
			expect(r).toMatchObject({ result: { membersTruncated: true } });
		});
	});

	it('waits for an asynchronous host member', async () => {
		const host = hostClass<null>({
			name: 'Slow',
			members: { Value: { get: async () => (await Promise.resolve(), vLng(42)) } },
		})(null);
		await paused(
			async (i) =>
				expect(await i.evaluate('Slow.Value + 1')).toMatchObject({ result: { value: 43 } }),
			{ globals: { Slow: host } },
		);
	});

	it('assigns through Me but never to it', async () => {
		const box = 'Public Size As Long\nPublic Sub Go()\nSize = 1\nEnd Sub';
		const answers: unknown[] = [];
		const program = compileProgram({
			modules: [
				{ name: 'M', kind: 'standard', source: 'Sub Main()\nDim b As New Box\nb.Go\nEnd Sub' },
				{ name: 'Box', kind: 'class', source: box },
			],
			debugger: {
				breakpoints: [{ module: 'Box', line: 3 }],
				onPause: async (_pause, i) => {
					for (const text of ['Set Me = Nothing', 'Me.Size = 9'])
						answers.push(await (i as DebugInspector).assign(text));
					answers.push(await (i as DebugInspector).evaluate('Size'));
					return 'continue' as const;
				},
			},
		});
		expect((await program.run('Main')).ok).toBe(true);
		expect(answers).toMatchObject([
			{ ok: false, message: 'Invalid use of Me keyword' },
			{ ok: true },
			{ ok: true, result: { value: 9 } },
		]);
	});
});
