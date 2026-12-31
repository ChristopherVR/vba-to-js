// Set with a value that is no object, and stores into the items of a Collection, compiled, translated
// and compiled again from the VBA the translation gives back. The lines are Excel's.
import { expect, it } from 'vitest';
import { runVba } from '../compile/test-support/run-vba';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';

const D = `Public N
Public Property Get Dv()
Attribute Dv.VB_UserMemId = 0
Dv = N
End Property
Public Property Let Dv(ByVal x)
N = x
End Property
`;
const H = `Public Va, Ob As Object
Public Property Get Pc() As Collection
Set Pc = Ob
End Property
Public Property Set Ps(x)
Set Va = x
End Property
`;

const program = (lines: readonly string[]) => [
	{ name: 'D', kind: 'class' as const, source: D },
	{ name: 'H', kind: 'class' as const, source: H },
	{
		name: 'M',
		kind: 'standard' as const,
		source: `Function F()
F = 5
End Function
Sub Main()
Dim c As New Collection, d As New D, k As New H, v, o As Object, z As Object, x, a(1), b(1) As Object
c.Add "text", "key": c.Add d, "obj": x = 5
Set v = c: Set o = c: Set z = k: Set k.Va = c: Set k.Ob = c
On Error Resume Next
${lines.map((l) => `${l}: Debug.Print Err.Number & "," & d.N: Err.Clear: d.N = 0`).join('\n')}
End Sub
`,
	},
];

/** What each line prints: compiled, translated, and compiled from the VBA that comes back. */
async function everyWay(lines: readonly string[]): Promise<Record<string, readonly string[]>> {
	const modules = program(lines);
	const { result, printed } = await translateAndRun(modules, 'M', 'Main');
	const back = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	).modules;
	const returned = modules.map((m) => ({
		...m,
		source: back.find((b) => b.name === m.name)?.code ?? '',
	}));
	return {
		compiled: (await runVba(modules, 'M.Main')).output,
		translated: printed,
		returned: (await runVba(returned, 'M.Main')).output,
	};
}

const same = (lines: readonly string[]) => ({
	compiled: lines,
	translated: lines,
	returned: lines,
});

it('raises 13 when a Variant is Set to a value that is no object, and 424 for an object', async () => {
	const cases: Record<string, string> = {
		'Set v = x': '13,',
		'Set a(0) = x': '13,0',
		'Set k.Va = x': '13,0',
		'Set k.Ps = x': '13,0',
		'Set k.Ps = F()': '13,0',
		'Set undeclared = x': '13,0',
		'Set o = x': '424,0',
		'Set b(0) = x': '424,0',
		'Set k.Ob = x': '424,0',
		'Set z.Va = x': '424,0',
		'Set c = x': '424,0',
	};
	expect(await everyWay(Object.keys(cases))).toEqual(same(Object.values(cases)));
});

it('gives a value to the object an item of a Collection is, however it is reached', async () => {
	const cases: Record<string, string> = {
		'v.Item("obj") = 1': '0,1',
		'o.Item("obj") = 2': '0,2',
		'v!obj = 3': '0,3',
		'o("obj") = 4': '0,4',
		'v("obj") = 5': '438,0',
		'k.Va("obj") = 6': '438,0',
		'z.Va("obj") = 7': '0,7',
		'k.Pc("obj") = 8': '0,8',
		'k.Va.Item("obj") = 9': '0,9',
		'k.Va!obj = 10': '0,10',
		'k.Ob("obj") = 11': '0,11',
	};
	expect(await everyWay(Object.keys(cases))).toEqual(same(Object.values(cases)));
});

it('refuses an item that is no object as Excel does', async () => {
	const cases: Record<string, string> = {
		'v.Item("key") = 1': '451,',
		'v!key = 1': '451,0',
		'c!key = 1': '424,0',
		'v.Item("none") = 1': '5,0',
		'z.Va("none") = 1': '5,0',
		'k.Va("none") = 1': '438,0',
		'k.Ob("key") = 1': '451,0',
		'k.Ob("none") = 1': '5,0',
		'Set v.Item("obj") = d': '438,0',
		'Set v!obj = d': '438,0',
		'v.Item(1, 2) = 5': '450,0',
	};
	expect(await everyWay(Object.keys(cases))).toEqual(same(Object.values(cases)));
});
