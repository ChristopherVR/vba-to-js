import { describe, expect, it } from 'vitest';
import { EMPTY, hostClass, vLng, vStr } from 'vba-interpreter/runtime';
import { printed, runVba } from '../test-support/run-vba';

/** A host object whose default member `Value` answers asynchronously. */
const asyncCell = () =>
	hostClass({
		name: 'Cell',
		defaultMember: 'Value',
		members: {
			Value: { get: () => Promise.resolve(vLng(5)), let: () => Promise.resolve() },
			Name: { get: () => Promise.resolve(vStr('n')) },
		},
		enumerate: () =>
			(async function* () {
				yield vLng(1);
				yield vLng(2);
			})(),
	})({});

const withHost = (body: string) => printed(body, { globals: { Host: asyncCell() } });

describe('implicit default members of asynchronous hosts', () => {
	it('settles a default member read through a Variant operand', async () => {
		const f = 'Function F(v As Variant) As Long\nF = v + 1\nEnd Function\n';
		expect(await withHost(`${f}Sub Main()\nDebug.Print F(Host)\nEnd Sub`)).toEqual([' 6 ']);
	});

	it('settles conditions, comparisons, Select Case, Print and concatenation', async () => {
		const src = `Sub P(v As Variant)
If v Then Debug.Print "if"
Debug.Print (v = 5)
Select Case v
Case 5: Debug.Print "case"
End Select
Debug.Print v
Debug.Print "x" & v
End Sub
Sub Main()
P Host
End Sub`;
		expect(await withHost(src)).toEqual(['if', 'True', 'case', ' 5 ', 'x5']);
	});

	it('settles stores into typed variables, Mid and Let through an Object parameter', async () => {
		const src = `Sub P(ByVal o As Object)
Dim l As Long
l = o
Dim s As String: s = "abc"
Mid(s, 1, 1) = o
o = 3
Debug.Print l; s
End Sub
Sub Main()
P Host
End Sub`;
		expect(await withHost(src)).toEqual([' 5 5bc']);
	});

	it('settles elements, UDT fields and Collection items holding the host', async () => {
		const src = `Type T
o As Object
End Type
Function FA(a() As Variant) As Long
FA = a(0) * 2
End Function
Function FU(t As T) As Long
FU = t.o + 1
End Function
Function FC(c As Collection) As Long
FC = c(1) + 1
End Function
Sub Main()
Dim a(0) As Variant
Set a(0) = Host
Dim t As T
Set t.o = Host
Dim c As New Collection
c.Add Host
Debug.Print FA(a); FU(t); FC(c)
End Sub`;
		expect(await withHost(src)).toEqual([' 10  6  6 ']);
	});

	it('settles a Let of the host into typed elements, fields and Property Let parameters', async () => {
		const cls = {
			name: 'C',
			kind: 'class' as const,
			source: `Public F As Long
Private mP As Long
Public Property Let P(ByVal x As Long)
mP = x
End Property
Public Property Get P() As Long
P = mP
End Property`,
		};
		const main = `Sub Main()
Dim a(0) As Long, v(0) As Variant, c As New C, o As Object
a(0) = Host
v(0) = Host
c.F = Host
c.P = Host
Set o = c
o.P = Host
Debug.Print a(0); v(0); c.F; c.P
End Sub`;
		const modules = [{ name: 'Module1', kind: 'standard' as const, source: main }, cls];
		expect(await printed(modules, { globals: { Host: asyncCell() } })).toEqual([' 5  5  5  5 ']);
	});

	it('enumerates an asynchronous host through a Variant', async () => {
		const src = `Function F(v As Variant) As Long
Dim x
For Each x In v
F = F + x
Next
End Function
Sub Main()
Debug.Print F(Host)
End Sub`;
		expect(await withHost(src)).toEqual([' 3 ']);
	});
});

const C1 = {
	name: 'C1',
	kind: 'class' as const,
	source: `Public Property Get Value() As Long
Attribute Value.VB_UserMemId = 0
G = G + 100
Value = 1
End Property
Public Property Let Value(ByVal x As Long)
Attribute Value.VB_UserMemId = 0
G = x
End Property`,
};
const mod = (source: string) => [{ name: 'Module1', kind: 'standard' as const, source }, C1];

describe('ByRef arguments and implicit default members', () => {
	it('sees a global changed by an implicit default Let (Excel: 42 42)', async () => {
		const src = `Public G As Long
Sub P(x As Long, ByVal o As C1)
o = 42
Debug.Print x; G
End Sub
Sub Main()
G = 1
P G, New C1
End Sub`;
		expect(await printed(mod(src))).toEqual([' 42  42 ']);
	});

	it('sees a global changed by an implicit default Get', async () => {
		const src = `Public G As Long
Sub P(x As Long, v As Variant)
Dim t As Long
t = v + 0
Debug.Print x; G
End Sub
Sub Main()
Dim o As New C1
G = 1
P G, o
End Sub`;
		expect(await printed(mod(src))).toEqual([' 101  101 ']);
	});
});

describe('host Promises and the run limits', () => {
	const never = () =>
		hostClass({ name: 'Never', members: { Wait: { get: () => new Promise(() => undefined) } } })(
			{},
		);

	it('ends a run whose host never answers at maxMillis', async () => {
		const t0 = Date.now();
		const r = await runVba('Sub Main()\nDebug.Print Host.Wait\nEnd Sub', 'Main', {
			globals: { Host: never() },
			limits: { maxMillis: 100 },
		});
		expect(r.result).toMatchObject({ ok: false, status: 'limit' });
		expect(Date.now() - t0).toBeLessThan(2_000);
	});

	it('cancels a run waiting on a host when the signal aborts', async () => {
		const ac = new AbortController();
		setTimeout(() => ac.abort(), 50);
		const r = await runVba('Sub Main()\nDebug.Print Host.Wait\nEnd Sub', 'Main', {
			globals: { Host: never() },
			signal: ac.signal,
		});
		expect(r.result).toMatchObject({ ok: false, status: 'cancel' });
	});

	it('leaves no unhandled rejection when a run is cancelled', async () => {
		const unhandled: unknown[] = [];
		const record = (e: unknown): void => {
			unhandled.push(e);
		};
		process.on('unhandledRejection', record);
		try {
			const ac = new AbortController();
			const host = hostClass({
				name: 'Abort',
				members: {
					Now: {
						call: () => {
							ac.abort();
							return EMPTY;
						},
					},
					Later: { get: () => new Promise(() => undefined) },
				},
			})({});
			// The run is cancelled at a sync host call, then its async procedure's Promise is waited on
			// after the guard already knows: that Promise must not be dropped unhandled.
			const src = 'Sub Main()\nHost.Now\nDebug.Print Host.Later\nEnd Sub';
			const r = await runVba(src, 'Main', { globals: { Host: host }, signal: ac.signal });
			expect(r.result).toMatchObject({ ok: false, status: 'cancel' });
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(unhandled).toEqual([]);
		} finally {
			process.off('unhandledRejection', record);
		}
	});

	it('checks the signal on procedure entry', async () => {
		const ac = new AbortController();
		const host = hostClass({
			name: 'Abort',
			members: {
				Now: {
					call: () => {
						ac.abort();
						return EMPTY;
					},
				},
			},
		})({});
		const src = `Sub Q()
Debug.Print "entered"
End Sub
Sub Main()
Host.Now
Q
End Sub`;
		const r = await runVba(src, 'Main', { globals: { Host: host }, signal: ac.signal });
		expect(r.result).toMatchObject({ ok: false, status: 'cancel' });
		expect(r.output).toEqual([]);
	});
});

describe('library results', () => {
	it('reads a library result without making the procedure async', async () => {
		const { compileToSource } = await import('../pipeline/compile');
		const src = 'Function F(s As String) As Boolean\nF = Len(s) > 3\nEnd Function\n';
		const out = compileToSource({ modules: [{ name: 'Module1', kind: 'standard', source: src }] });
		expect(out.source).not.toMatch(/async function/);
		expect(out.source).not.toMatch(/\$\.dv\(/);
	});
});
