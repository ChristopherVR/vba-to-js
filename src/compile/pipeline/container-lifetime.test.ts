// Class_Terminate runs when the last reference goes, wherever VBA code can keep an object: arrays
// held by Variants and their copies, record fields, Static variables, parameters, function results,
// items of Collections and Dictionaries, and temporaries. Each macro prints between its steps, so
// the output shows the statement that ended each object.
import { describe, expect, it } from 'vitest';
import { EMPTY, arrayOf, hostClass, vArr } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from '../index';
import { DEBUGGED } from '../test-support/run-vba';

const TRACER = `Public N
Public Held As Variant
Private Sub Class_Terminate()
  Debug.Print "t" & N
End Sub`;
const HOLDER = `Private arr(1) As C
Private v As Variant
Private list() As Variant
Private rec As R
Private Type R
  O As C
  A(1) As Variant
End Type
Public Sub Fill()
  Set arr(0) = Mk("arr")
  v = Array(Mk("v"))
  ReDim list(0): Set list(0) = Mk("list")
  Set rec.O = Mk("rec"): Set rec.A(1) = Mk("recA")
End Sub
Public Sub Keep()
  Static last As C, s(1) As C, w, r As R
  Set last = Mk("s1"): Set s(0) = Mk("s2"): w = Array(Mk("s3")): Set r.A(0) = Mk("s4")
End Sub
Public Sub Take(ByVal c As C, n As C)
End Sub
Public Property Get Items()
  Items = v
End Property
Public Sub Late(ByRef x As Long)
  Debug.Print TypeName(x)
  x = x + 40000
End Sub
Public Sub LateObject(ByRef x As C)
  Set x = Mk("late")
End Sub`;
const COMMON = `Public G As Variant
Public Recs() As T
Public Type T
  O As C
  V As Variant
  A(1) As C
End Type
Public Type Outer
  In1 As T
  L() As T
End Type
Function Mk(n) As C
  Set Mk = New C: Mk.N = n
End Function
Function Arr(n)
  Arr = Array(Mk(n))
End Function
Function Rec(n) As T
  Set Rec.O = Mk(n)
End Function
Sub Say(s)
  Debug.Print s
End Sub
`;

async function output(
	body: string,
	more = '',
	options: Partial<CompileOptions> = {},
): Promise<string> {
	const out: string[] = [];
	const program = compileProgram({
		modules: [
			{ name: 'M', kind: 'standard', source: `${COMMON}Sub Main()\n${body}\nEnd Sub\n${more}` },
			{ name: 'C', kind: 'class', source: TRACER },
			{ name: 'Holder', kind: 'class', source: HOLDER },
		],
		...options,
		session: { debug: { print: (line) => void out.push(line.trim()) } },
	});
	const r = await program.run('Main');
	if (r.status !== 'completed') out.push(`${r.status} ${JSON.stringify(r.error ?? r.message)}`);
	return out.join(' ');
}

const CASES: [name: string, body: string, expected: string, more?: string][] = [
	[
		'Array() in a Variant',
		'Dim v: v = Array(Mk("a"), Mk("b")): Say 1: v = Empty: Say 2',
		'1 ta tb 2',
	],
	['a temporary array', 'Say UBound(Array(Mk("a"))): Say 1', '0 ta 1'],
	[
		'ReDim of a Variant',
		'Dim w: ReDim w(1): Set w(0) = Mk("a"): Say 1: ReDim w(1): Say 2',
		'1 ta 2',
	],
	[
		'ReDim Preserve',
		'Dim w: ReDim w(1): Set w(0) = Mk("a"): Set w(1) = Mk("b"): ReDim Preserve w(0): Say 1: Erase w: Say 2',
		'tb 1 ta 2',
	],
	[
		'copies',
		'Dim v, x: v = Array(Mk("a")): x = v: v = Empty: Say 1: Set x(0) = Nothing: Say 2',
		'1 ta 2',
	],
	[
		'an element read into its own variable',
		'Dim v: v = Array(Array(Mk("a")), Mk("b")): v = v(0): Say 1: Set v = v(0): Say 2: Set v = Nothing: Say 3',
		'tb 1 2 ta 3',
	],
	[
		'nested arrays',
		'Dim v, x: v = Array(Array(Array(Mk("a")))): x = v(0): v = 1: Say 1: x(0)(0) = 2: Say 2: Set x(0)(0) = Mk("b"): x = 1: Say 3',
		'1 ta 2 tb 3',
	],
	['a record field', 'Dim r As T: Set r.O = Mk("a"): Say 1: Set r.O = Nothing: Say 2', '1 ta 2'],
	[
		'records that go with their procedure',
		'Call S: Say 2',
		'1 to tv ta 2',
		'Sub S()\nDim r As T: Set r.O = Mk("o"): r.V = Array(Mk("v")): Set r.A(1) = Mk("a"): Say 1\nEnd Sub',
	],
	[
		'record copies',
		'Dim r As T, q As T: Set r.O = Mk("a"): Set q.O = Mk("b"): q = r: Say 1: Set r.O = Nothing: Say 2: q = r: Say 3',
		'tb 1 2 ta 3',
	],
	[
		'arrays of records',
		'Dim a() As T: ReDim a(1): Set a(1).O = Mk("a"): a(0) = a(1): Set a(1).O = Nothing: Say 1: ReDim Preserve a(2): Set a(2).O = Mk("b"): Say 2: Erase a: Say 3',
		'1 2 ta tb 3',
	],
	[
		'a fixed array of records',
		'Dim a(1) As T: Set a(0).A(1) = Mk("a"): Erase a: Say 1: Set a(0).O = Mk("b"): Say 2: Erase a: Say 3',
		'ta 1 2 tb 3',
	],
	[
		'nested records',
		'Dim o As Outer, q As Outer: ReDim o.L(0): Set o.L(0).O = Mk("a"): Set o.In1.O = Mk("b"): q = o: o = E(): Say 1: q = o: Say 2',
		'1 tb ta 2',
		'Function E() As Outer\nEnd Function',
	],
	['module variables', 'G = Array(Mk("a")): Say 1: G = 0: Say 2', '1 ta 2'],
	[
		'Static variables',
		'Call S: Say 1: Call S: Say 2',
		'1 ta 2',
		'Sub S()\nStatic v, n: v = Array(Mk("a" & n)): n = n + 1\nEnd Sub',
	],
	[
		'function results',
		'Dim v: v = Arr("a"): Say 1: v = Arr("b"): Say 2: Say Arr("c")(0).N: Say 3: Arr "d": Say 4: v = 0',
		'1 ta 2 c tc 3 td 4 tb',
	],
	[
		'a record result',
		'Dim r As T: r = Rec("a"): Say 1: Say Rec("b").O.N: Say 2: r = E(): Say 3',
		'1 b tb 2 ta 3',
		'Function E() As T\nEnd Function',
	],
	[
		'ByVal arrays',
		'Dim v: v = Array(Mk("a")): S v: Say 2: S Arr("b"): Say 3: v = 0',
		'x 2 x tb 3 ta',
		'Sub S(ByVal p)\np = Empty: Say "x"\nEnd Sub',
	],
	[
		'ByRef arrays',
		'Dim v: v = Array(Mk("a")): S v: Say 2: S Arr("b"): Say 3',
		'ta x 2 tb x 3',
		'Sub S(p)\nSet p(0) = Nothing: Say "x"\nEnd Sub',
	],
	[
		'an element passed ByRef while its array goes',
		'G = Array(Mk("a")): S G(0): Say 3: G = 0',
		'10 ta 2 3 tb',
		'Sub S(p)\nOn Error Resume Next: G = Empty: Say Err.Number: Set p = Mk("b"): Say 2\nEnd Sub',
	],
	[
		'a field passed ByRef while its record goes',
		'ReDim Recs(0): Set Recs(0).O = Mk("a"): S Recs(0).O: Say 3',
		'1 ta 2 tb 3',
		'Sub S(p As C)\nErase Recs: Say 1: Set p = Mk("b"): Say 2\nEnd Sub',
	],
	[
		'ParamArray temporaries',
		'S Mk("a"), Mk("b"): Say 1',
		'ta in tb 1',
		'Sub S(ParamArray p())\nSet p(0) = p(1): Say "in"\nEnd Sub',
	],
	[
		'ParamArray variables',
		'Dim o As C: Set o = Mk("a"): S o, Arr("b"): Say 4',
		'1 tb 2 3 ta 4 tc',
		'Sub S(ParamArray p())\nSet p(0) = Nothing: Say 1: p(1) = 0: Say 2: Set p(0) = Mk("c"): Say 3\nEnd Sub',
	],
	[
		'a ParamArray kept in a Variant',
		'Dim o As C: Set o = Mk("a"): S o: Say 1: G = 0: Say 2: Set o = Nothing: Say 3',
		'1 2 ta 3',
		'Sub S(ParamArray p())\nG = p\nEnd Sub',
	],
	[
		'Collection items',
		'Dim c As New Collection, v: c.Add Array(Mk("a")): v = c(1): c.Remove 1: Say 1: v = 0: Say 2: c.Add Arr("b"): Set c = Nothing: Say 3',
		'1 ta 2 tb 3',
	],
	[
		'Dictionary items, Items and Keys',
		'Dim d, v, k: Set d = CreateObject("Scripting.Dictionary"): d.Add Mk("k"), Array(Mk("a")): Set d(2) = Mk("b"): v = d.Items: k = d.Keys: d.RemoveAll: Say 1: v = 0: Say 2: k = 0: Say 3',
		'1 ta tb 2 tk 3',
	],
	[
		'For Each over an array nothing else holds',
		'Dim e: For Each e In Array(Mk("a"), Mk("b")): Say e.N: Next: Say 1: Set e = Nothing: Say 2',
		'a b 1 2 ta tb',
	],
	[
		'With over a record nothing else holds',
		'With Rec("a"): Say 1: Say .O.N: End With: Say 2: With Rec("b").O: Say .N: End With: Say 3',
		'1 a ta 2 b tb 3',
	],
	[
		'fields of an instance',
		'Dim h As New Holder: h.Fill: Say 1: Set h = Nothing: Say 2',
		'1 tarr tv tlist trec trecA 2',
	],
	[
		'Static variables of an instance',
		'Dim h As New Holder: h.Keep: Say 1: Set h = Nothing: Say 2',
		'1 ts1 ts2 ts3 ts4 2',
	],
	[
		'an array from a Property Get',
		'Dim h As New Holder: h.Fill: Set h.Items()(0) = Mk("x"): Say 1: Say h.Items()(0).N: Set h = Nothing: Say 2',
		'tx 1 v tarr tv tlist trec trecA 2',
	],
	[
		'arguments of a call that fails',
		'Dim h As New Holder: Dim five: five = 5: On Error Resume Next: h.Take Mk("a"), (five): Say Err.Number: h.Take Mk("b"), Mk(1 / 0): Say Err.Number',
		'ta 424 tb 11',
	],
	[
		'an error that leaves a procedure',
		'On Error Resume Next: Call S: Say Err.Number',
		'ta tb 5',
		'Sub S()\nDim v, r As T: v = Arr("b"): Set r.O = Mk("a"): Err.Raise 5\nEnd Sub',
	],
	[
		'an object in the array it terminates with',
		'Dim v: v = Array(Mk("a")): v(0).Held = Array(Mk("b")): v = 0: Say 1',
		'ta tb 1',
	],
	[
		'fixed arrays of other shapes in the Variant field of an assigned record',
		'Dim r As T, q As T, a(1), b(3) As Long: Set a(0) = Mk("a"): r.V = a: b(3) = 7: q.V = b: r = q: Say TypeName(r.V) & UBound(r.V) & r.V(3): Set a(0) = Nothing: q.V = a: r = q: Say UBound(r.V)',
		'Long()37 ta 1',
	],
	['End', 'Dim v, r As T: v = Arr("a"): Set r.O = Mk("b"): End', 'end undefined'],
];

describe('Class_Terminate of objects in arrays and records', () => {
	it.each(CASES)('%s', async (_name, body, expected, more) => {
		expect(await output(body, more)).toBe(expected);
		expect(await output(body, more, DEBUGGED)).toBe(expected);
	});

	it('never terminates what a host was given in an array, or may keep of its own', async () => {
		const own = arrayOf([EMPTY]);
		const Host = hostClass<null>({
			name: 'Host',
			members: { Keep: { call: () => EMPTY }, Own: { get: () => vArr(own) } },
		})(null);
		const body = `Dim v: v = Array(Mk("a")): Host.Keep v: Set v(0) = Mk("b"): v = 0
Host.Keep Array(Mk("c")): Set Host.Own()(0) = Mk("d"): Say 1`;
		expect(await output(body, '', { globals: { Host } })).toBe('1');
	});

	it('gives a function result to JavaScript with its objects alive', async () => {
		const out: string[] = [];
		const program = compileProgram({
			modules: [
				{
					name: 'M',
					kind: 'standard',
					source: `${COMMON}Function Main()\nMain = Arr("a")\nEnd Function`,
				},
				{ name: 'C', kind: 'class', source: TRACER },
			],
			session: { debug: { print: (line) => void out.push(line) } },
		});
		expect((await program.run('Main')).status).toBe('completed');
		expect(out).toEqual([]);
	});

	it('releases arrays nested deeper than the JavaScript stack goes', async () => {
		const body = `Dim c As Collection, k As Collection, i As Long: Set c = New Collection: c.Add Mk("a")
For i = 1 To 20000: Set k = New Collection: k.Add Array(c): Set c = k: Next
Set k = Nothing: Say 1: Set c = Nothing: Say 2`;
		expect(await output(body)).toBe('1 ta 2');
	});
});
