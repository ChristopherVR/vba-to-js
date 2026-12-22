import { describe, expect, it } from 'vitest';
import { hostClass, vStr } from 'vba-interpreter/runtime';
import { SandboxValidator } from '../load/validator';
import { compileToSource } from './compile';
import { printed, runVba } from '../test-support/run-vba';

// A project class may declare members whose names are JavaScript machinery (`toString`,
// `valueOf`, `constructor`, `call`, ...). VBA runs them like any other member; the sandbox guard
// refuses those names only on objects that did not declare them.

const NAMES = [
	'toString',
	'valueOf',
	'Constructor',
	'call',
	'apply',
	'bind',
	'hasOwnProperty',
	'Prototype',
	'isPrototypeOf',
	'toLocaleString',
	'length',
	'Caller',
	'Arguments',
];

/** `call` is a keyword, so its declaration and unqualified uses need brackets. */
const decl = (n: string) => (n === 'call' ? '[call]' : n);

const machineryClass = () =>
	NAMES.map(
		(n) => `Public Function ${decl(n)}() As String\n    ${decl(n)} = "${n}"\nEnd Function\n`,
	).join('') +
	`Public Sub SelfTest()\n${NAMES.map((n) => `    Debug.Print ${decl(n)}(); Me.${n}()\n`).join('')}End Sub\n`;

describe('project class members named like JavaScript machinery', () => {
	it('runs them early bound, late bound, through a Variant, CallByName and Me', async () => {
		const calls = NAMES.map(
			(n) =>
				`    Debug.Print o.${n}(); v.${n}(); w.${n}; CallByName(o, "${n}", VbMethod); CallByName(v, "${n}", VbMethod)\n`,
		).join('');
		const main = `Sub Main()\n    Dim o As New K, v As Object, w\n    Set v = o\n    Set w = o\n${calls}    o.SelfTest\nEnd Sub\n`;
		const lines = await printed([
			{ name: 'Module1', kind: 'standard', source: main },
			{ name: 'K', kind: 'class', source: machineryClass() },
		]);
		expect(lines).toEqual([...NAMES.map((n) => n.repeat(5)), ...NAMES.map((n) => n.repeat(2))]);
	});

	it('finds them by VBA name in any case, as properties, defaults and interface members', async () => {
		const iface = 'Public Function toString() As String\nEnd Function\n';
		const cls = `Implements I
Private mC As Long
Public Property Get Constructor() As Long
    Constructor = mC
End Property
Public Property Let Constructor(ByVal x As Long)
    mC = x
End Property
Public Function valueOf() As Long
Attribute valueOf.VB_UserMemId = 0
    valueOf = 42
End Function
Private Function I_toString() As String
    I_toString = "via I"
End Function
Public Function TOSTRING() As String
    TOSTRING = "own"
End Function
`;
		const main = `Sub Main()
    Dim o As New K, v As Object, w, i As I, z
    Set v = o
    Set w = o
    Set i = o
    o.constructor = 5
    v.CONSTRUCTOR = v.constructor + 1
    w.Constructor = w.constructor + 1
    Debug.Print o.Constructor; i.toString(); v.tostring; o; v; w + 0
    z = o
    Debug.Print z
    CallByName v, "constructor", VbLet, 9
    Debug.Print CallByName(v, "CONSTRUCTOR", VbGet)
End Sub
`;
		const lines = await printed([
			{ name: 'Module1', kind: 'standard', source: main },
			{ name: 'K', kind: 'class', source: cls },
			{ name: 'I', kind: 'class', source: iface },
		]);
		expect(lines).toEqual([' 7 via Iown 42  42  42 ', ' 42 ', ' 9 ']);
	});

	it('raises 438 for a Let of an object without a default member, as Excel does', async () => {
		const main = 'Sub Main()\n    Dim o As New K, w\n    w = o\nEnd Sub\n';
		const r = await runVba([
			{ name: 'Module1', kind: 'standard', source: main },
			{ name: 'K', kind: 'class', source: machineryClass() },
		]);
		expect(r.result.ok).toBe(false);
		expect(r.result.ok ? 0 : r.result.error?.number).toBe(438);
	});

	it('keeps the generated text inside the sandbox', () => {
		const out = compileToSource({
			modules: [
				{
					name: 'Module1',
					kind: 'standard',
					source: 'Sub Main()\nDim o As New K\nDebug.Print o.toString()\nEnd Sub',
				},
				{ name: 'K', kind: 'class', source: machineryClass() },
			],
		});
		expect(out.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		expect(() => new SandboxValidator().validate(out.source)).not.toThrow();
	});
});

describe('the member guard on objects that did not declare the member', () => {
	const MACHINERY = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '[__proto__]'];
	const probes = (subject: string) =>
		MACHINERY.map(
			(m) =>
				`    Debug.Print ${subject}.${m}: Debug.Print Err.Number: Err.Clear\n` +
				`    Debug.Print CallByName(${subject}, "${m.replace(/[[\]]/g, '')}", VbGet): Debug.Print Err.Number: Err.Clear\n`,
		).join('');
	const numbers = (lines: readonly string[]) =>
		lines.filter((l) => /^\s*\d+\s*$/.test(l)).map((l) => Number(l));

	it('refuses machinery on built-in objects', async () => {
		const src = `Sub Main()\n    Dim c As New Collection, d As Object\n    Set d = c\n    On Error Resume Next\n${probes('d')}End Sub\n`;
		const lines = await printed(src);
		expect(numbers(lines)).toEqual(Array(MACHINERY.length * 2).fill(438));
		expect(lines.join('')).not.toMatch(/function|native code|object/i);
	});

	it.each(MACHINERY.slice(0, -1))(
		'does not compile %s on a Collection variable',
		async (member) => {
			const src = `Sub Main()\n    Dim c As New Collection\n    Debug.Print c.${member}\nEnd Sub\n`;
			const { output, diagnostics } = await runVba(src);
			expect(output).toEqual([]);
			expect(diagnostics).toEqual([`Module1 3: Method or data member not found: ${member}`]);
		},
	);

	it('refuses machinery on host objects', async () => {
		const host = hostClass({ name: 'Doc', members: { Name: { get: () => vStr('doc') } } })({});
		const src = `Sub Main()\n    Dim h As Object\n    Set h = Host\n    On Error Resume Next\n    Debug.Print Host.Name\n${probes('Host')}${probes('h')}End Sub\n`;
		const lines = await printed(src, { globals: { Host: host } });
		expect(lines[0]).toBe('doc');
		expect(numbers(lines)).toEqual(Array(MACHINERY.length * 4).fill(438));
		expect(lines.join('')).not.toMatch(/function|native code|object/i);
	});

	it('refuses machinery a project class did not declare', async () => {
		const cls = 'Public Function Name() As String\n    Name = "k"\nEnd Function\n';
		const main = `Sub Main()\n    Dim o As Object\n    Set o = New K\n    On Error Resume Next\n${probes('o')}End Sub\n`;
		const lines = await printed([
			{ name: 'Module1', kind: 'standard', source: main },
			{ name: 'K', kind: 'class', source: cls },
		]);
		expect(numbers(lines)).toEqual(Array(MACHINERY.length * 2).fill(438));
		expect(lines.join('')).not.toMatch(/function|native code|object/i);
	});
});
