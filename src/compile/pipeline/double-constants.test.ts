import { describe, expect, it } from 'vitest';
import { hostClass, vDbl, vInt, vLng, vStr } from 'vba-interpreter/runtime';
import { runVba } from '../test-support/run-vba';

async function run(body: string) {
	const { result } = await runVba(`Function Main() As Variant
    ${body}
End Function`);
	return result;
}

describe('Double constants in compiled procedures', () => {
	it.each([
		['Second(CDate(0.5 / 86400 + 10 / 86400))', vInt(10)],
		['(0.1# + 0.2#) - 0.3#', vDbl(2 ** -55)],
		['(1# + 1# / 9007199254740992#) - 1#', vDbl(2 ** -53)],
		['(9223372036854775808# + 1#) - 9223372036854775808#', vDbl(1)],
	])('keeps extra precision within %s', async (expression, value) => {
		expect(await run('Main = ' + expression)).toMatchObject({ ok: true, value });
	});

	it('rounds each term stored in a Double before addition', async () => {
		const result = await run(`Dim a As Double, b As Double
    a = 0.5 / 86400
    b = 10 / 86400
    Main = Second(CDate(a + b))`);
		expect(result).toMatchObject({ ok: true, value: vInt(11) });
	});

	it.each([
		['32767 + 1 + 0#', 6],
		['1# / 0#', 11],
	] as const)('keeps %s trappable', async (expression, number) => {
		expect(
			await run(`On Error Resume Next
    Main = ${expression}
    Main = Err.Number`),
		).toMatchObject({ ok: true, value: vLng(number) });
	});
});

it('awaits each typed operand once and stops at the first failed operation', async () => {
	const seen: number[] = [];
	const bridge = hostClass({
		name: 'Bridge',
		members: {
			Read: {
				get: async (_, args) => {
					const id = args[0];
					if (id?.vt !== 3) throw new Error('Long expected');
					seen.push(id.v);
					await Promise.resolve();
					return vDbl(id.v === 2 ? 1 : 2 ** 53);
				},
			},
		},
	})({});
	const source = `Function Measured(ByVal id As Long) As Double
    Measured = Bridge.Read(id)
End Function
Function Main() As String
    Dim d As Double
    d = Measured(1) + Measured(2) - Measured(3)
    Main = CStr(d)
    On Error Resume Next
    d = Measured(4) / 0# + Measured(5)
    Main = Main & ":" & Err.Number
End Function`;
	const run = await runVba(source, 'Main', { globals: { Bridge: bridge } });
	expect(run.result).toMatchObject({ ok: true, value: vStr('1:11') });
	expect(seen).toEqual([1, 2, 3, 4]);
});
