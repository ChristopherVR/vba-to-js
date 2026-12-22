// Behaviours from the independent review that the Excel-captured corpus cannot show (an unhandled
// error in an event handler or Class_Terminate stops Excel with a dialog), and probes of the
// compiler review: each matches what Office does.
import { describe, expect, it } from 'vitest';
import type { VbaSourceModule } from 'vba-interpreter/exec';
import { compileProgram } from './compile';
import { VbaRuntimeError, hostClass, vLng, type Value } from 'vba-interpreter/runtime';

const mod = (name: string, kind: VbaSourceModule['kind'], source: string): VbaSourceModule => ({
	name,
	kind,
	source: source.replace(/\r?\n/g, '\r\n'),
});

async function printed(modules: VbaSourceModule[], entry = 'Main') {
	const lines: string[] = [];
	const p = compileProgram({ modules, session: { debug: { print: (l) => lines.push(l) } } });
	const result = await p.run(entry);
	return { lines, result, p };
}

const TRACER = mod('C1', 'class', 'Private Sub Class_Terminate()\n  G = -1\nEnd Sub\n');

describe('review behaviours', () => {
	it('does not construct unused or cleared As New locals or fields during cleanup', async () => {
		const { lines, result } = await printed([
			mod(
				'Trace',
				'class',
				`Public Tag As String
Private Sub Class_Initialize()
    Debug.Print "new"
End Sub
Private Sub Class_Terminate()
    Debug.Print "release " & Tag
End Sub
`,
			),
			mod(
				'Container',
				'class',
				`Private unused As New Trace
Private active As New Trace
Public Sub UseField()
    active.Tag = "field"
End Sub
`,
			),
			mod(
				'Module1',
				'standard',
				`Sub Run()
    Dim unused As New Trace, t As New Trace, owner As New Container
    t.Tag = "local"
    Set t = Nothing
    owner.UseField
End Sub
Sub Fails()
    Dim unused As New Trace
    Err.Raise 5
End Sub
Sub Main()
    Run
    Debug.Print "returned"
    On Error GoTo caught
    Fails
    Exit Sub
caught:
    Debug.Print Err.Number
End Sub
`,
			),
		]);
		expect(result).toMatchObject({ status: 'completed' });
		expect(lines).toEqual(['new', 'release local', 'new', 'release field', 'returned', ' 5 ']);
	});

	it('keeps a New object passed as an argument until the caller statement ends', async () => {
		const { lines } = await printed([
			TRACER,
			mod(
				'Module1',
				'standard',
				'Public G As Long\nSub P(x As Long, ByVal o As C1)\n  Set o = Nothing\n  Debug.Print "in"; x; G\nEnd Sub\nSub Main()\n  G = 1\n  P G, New C1\n  Debug.Print "after"; G\nEnd Sub\n',
			),
		]);
		expect(lines).toEqual(['in 1  1 ', 'after-1 ']);
	});

	it("lets an error leave an event handler unhandled, past the raiser's On Error", async () => {
		const { lines, result } = await printed([
			mod(
				'CSrc',
				'class',
				'Public Event Ping()\nPublic Sub Fire()\n  RaiseEvent Ping\n  Debug.Print "after RaiseEvent"\nEnd Sub\n',
			),
			mod(
				'CLis',
				'class',
				'Private WithEvents src As CSrc\nPublic Sub Attach(ByVal s As CSrc)\n  Set src = s\nEnd Sub\nPrivate Sub src_Ping()\n  Err.Raise 7001, , "handler failed"\nEnd Sub\n',
			),
			mod(
				'Module1',
				'standard',
				'Sub Main()\n  Dim s As New CSrc, l As New CLis\n  l.Attach s\n  On Error GoTo h\n  s.Fire\n  Exit Sub\nh:\n  Debug.Print "trapped"\nEnd Sub\n',
			),
		]);
		expect(lines).toEqual([]);
		expect(result).toMatchObject({ status: 'runtime', error: { number: 7001 } });
	});

	it('drops an error that leaves Class_Terminate and leaves Err as it was', async () => {
		const { lines } = await printed([
			mod('CT', 'class', 'Private Sub Class_Terminate()\n  Err.Raise 6001\nEnd Sub\n'),
			mod(
				'Module1',
				'standard',
				'Sub Main()\n  Dim t As CT\n  Set t = New CT\n  Set t = Nothing\n  Debug.Print "after"; Err.Number\nEnd Sub\n',
			),
		]);
		expect(lines).toEqual(['after 0 ']);
	});

	it('raises 28 for recursive GoSub, trappable only by a caller', async () => {
		const { lines } = await printed([
			mod(
				'Module1',
				'standard',
				'Sub Deep()\n  On Error GoTo h\nagain:\n  GoSub again\n  Exit Sub\nh:\n  Debug.Print "own handler"\nEnd Sub\nSub Main()\n  On Error GoTo h\n  Deep\n  Exit Sub\nh:\n  Debug.Print "caller"; Err.Number\nEnd Sub\n',
			),
		]);
		expect(lines).toEqual(['caller 28 ']);
	});

	it('reports a Private member reached through an object or Me as a compile error', () => {
		const p = compileProgram({
			modules: [
				mod(
					'CK',
					'class',
					'Private Sub Hidden()\nEnd Sub\nPublic Sub Show()\n  Me.Hidden\nEnd Sub\n',
				),
				mod('Module1', 'standard', 'Sub Main()\n  Dim k As New CK\n  k.Hidden\nEnd Sub\n'),
			],
		});
		const found = p.diagnostics.filter((d) => d.code === 'method-or-data-member-not-found');
		expect(found.map((d) => d.module).sort()).toEqual(['CK', 'Module1']);
	});

	it('terminates objects a Collection held when they are removed', async () => {
		const { lines } = await printed([
			mod('CT', 'class', 'Private Sub Class_Terminate()\n  Debug.Print "bye"\nEnd Sub\n'),
			mod(
				'Module1',
				'standard',
				'Sub Main()\n  Dim c As New Collection\n  c.Add New CT\n  Debug.Print "added"\n  c.Remove 1\n  Debug.Print "removed"\nEnd Sub\n',
			),
		]);
		expect(lines).toEqual(['added', 'bye', 'removed']);
	});

	it('waits for an asynchronous Class_Initialize of a Dim As New variable', async () => {
		const host = hostClass<null>({
			name: 'Host',
			members: { Slow: { get: () => new Promise<Value>((r) => setTimeout(() => r(vLng(7)), 1)) } },
		})(null);
		const lines: string[] = [];
		const p = compileProgram({
			modules: [
				mod(
					'C1',
					'class',
					'Public N As Long\nPrivate Sub Class_Initialize()\n  N = Host.Slow\nEnd Sub\n',
				),
				mod('Module1', 'standard', 'Sub Main()\n  Dim o As New C1\n  Debug.Print o.N\nEnd Sub\n'),
			],
			globals: { Host: host },
			session: { debug: { print: (l) => lines.push(l) } },
		});
		expect(await p.run('Main')).toMatchObject({ status: 'completed' });
		expect(lines).toEqual([' 7 ']);
	});

	it('asks the global object again in the next run after it answered 438', async () => {
		let ready = false;
		const app = hostClass<null>({
			name: 'Application',
			members: {
				Answer: {
					get: () => {
						if (!ready) throw new VbaRuntimeError(438);
						return vLng(42);
					},
				},
			},
		})(null);
		const lines: string[] = [];
		const p = compileProgram({
			modules: [mod('Module1', 'standard', 'Sub Main()\n  Debug.Print Answer\nEnd Sub\n')],
			globalObject: app,
			session: { debug: { print: (l) => lines.push(l) } },
		});
		await p.run('Main');
		ready = true;
		await p.run('Main');
		expect(lines).toEqual(['', ' 42 ']);
	});
	it('evaluates an index only after its base has settled', async () => {
		const host = hostClass<null>({
			name: 'Host',
			members: { Slow: { get: () => new Promise<Value>((r) => setTimeout(() => r(vLng(1)), 1)) } },
		})(null);
		const lines: string[] = [];
		const p = compileProgram({
			modules: [
				mod(
					'Module1',
					'standard',
					'Function GetArr() As Long()\n  Dim a(1) As Long, t\n  t = Host.Slow\n  Debug.Print "base"\n  GetArr = a\nEnd Function\nSub Main()\n  On Error Resume Next\n  Debug.Print GetArr()(1 / 0)\n  Debug.Print Err.Number\nEnd Sub\n',
				),
			],
			globals: { Host: host },
			session: { debug: { print: (l) => lines.push(l) } },
		});
		expect(await p.run('Main')).toMatchObject({ status: 'completed' });
		expect(lines).toEqual(['base', ' 11 ']);
	});
});
