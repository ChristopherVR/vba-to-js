// Declared DLL procedures, Shell, SendKeys and AppActivate, which only the platform can provide.
import { describe, expect, it } from 'vitest';
import { vDate, vInt, vLng, vStr, type VbaPlatform } from 'vba-interpreter/runtime';
import { compileProgram } from './compile';

const SOURCE = `Private Declare PtrSafe Function GetTickCount Lib "kernel32" () As Long
Private Declare PtrSafe Sub Sleep Lib "KERNEL32.DLL" (ByVal ms As Long)
Private Declare PtrSafe Function UserName Lib "advapi32.dll" Alias "GetUserNameA" (ByVal buffer As String, size As Long) As Long
Private Declare PtrSafe Function Nope Lib "user32" () As Long
Function Main() As String
%
End Function`;

async function run(body: string, platform: Partial<VbaPlatform> = {}) {
	const p = compileProgram({
		modules: [{ name: 'M', kind: 'standard', source: SOURCE.replace('%', body) }],
		session: { platform: { name: 'test', ...platform } },
	});
	const r = await p.run('Main');
	const value = r.status === 'completed' && r.value && 'v' in r.value ? r.value.v : r;
	return { value, warnings: p.diagnostics.map((d) => d.message) };
}

describe('Declare', () => {
	const slept: unknown[] = [];
	const declares: NonNullable<VbaPlatform['declares']> = {
		'kernel32!gettickcount': () => vInt(1234),
		'kernel32.dll!Sleep': async ([ms]) => {
			await Promise.resolve();
			slept.push(ms?.get());
		},
		'advapi32!GetUserNameA': ([buffer, size]) => {
			buffer?.set(vStr('ann'));
			size?.set(vLng(4));
			return vDate(1);
		},
	};

	it('calls the function the host gives, with the declared types', async () => {
		const { value } = await run(
			`Dim s As String, n As Long: s = Space(9): n = 9
Sleep "20"
Main = GetTickCount & "," & GetTickCount() & "," & UserName(s, n) & s & n & TypeName(UserName(s, n))`,
			{ declares },
		);
		expect(value).toBe('1234,1234,1ann4Long');
		expect(slept).toEqual([vLng(20)]);
	});

	it('refuses the others with 445 and warns about them', async () => {
		const { value, warnings } = await run('Main = Nope', { declares });
		expect(value).toMatchObject({ error: { number: 445 } });
		expect(warnings).toEqual(['Declare statements are not supported in this environment: Nope']);
		expect((await run('Sleep 1')).value).toMatchObject({ error: { number: 445 } });
	});

	it('checks the arguments', async () => {
		const number = async (body: string) =>
			((await run(body, { declares })).value as { error?: { number: number } }).error?.number;
		expect(await number('Sleep 1, 2')).toBe(450);
		expect(await number('Sleep')).toBe(449);
		expect(await number('Sleep "x"')).toBe(13);
		expect(await number('Sleep size:=2')).toBe(448);
	});
});

describe('what a host answers for a Declare', () => {
	it.each([
		[{ vt: 3, v: 1e20 }, 6],
		[{ vt: 3, v: 1.5 }, 13],
		[{ vt: 3 }, 13],
		[{ vt: 5, v: 1e300 }, 6],
	])('is checked: %j', async (answer, number) => {
		const declares = { 'kernel32!gettickcount': () => answer as never };
		const { value } = await run('Main = GetTickCount()', { declares });
		expect(value).toMatchObject({ error: { number } });
	});
});

describe('Shell, SendKeys and AppActivate', () => {
	it('go to the platform', async () => {
		const seen: unknown[] = [];
		const { value } = await run(
			'Main = TypeName(Shell("calc.exe", vbNormalFocus)) & Shell("x"): SendKeys "%{F4}", True: AppActivate "Calc"',
			{
				shell: async (...a) => (seen.push(a), 42),
				sendKeys: (...a) => void seen.push(a),
				appActivate: async (...a) => void seen.push(a),
			},
		);
		expect(value).toBe('Double42');
		expect(seen).toEqual([
			['calc.exe', 1],
			['x', 2],
			['%{F4}', true],
			['Calc', false],
		]);
	});

	it('raise 445 without it', async () => {
		for (const call of ['Main = Shell("x")', 'SendKeys "x"', 'AppActivate "x"'])
			expect((await run(call)).value).toMatchObject({ error: { number: 445 } });
	});
});
