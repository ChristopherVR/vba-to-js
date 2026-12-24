// ByRef arguments in a debug build. Every ByRef parameter is a reference there, so a debugger can
// assign to it, while the ordinary build passes many by value: the conversion to the parameter's
// type, and its errors, must stay where they are.
import { createInterpreter } from 'vba-interpreter';
import { describe, expect, it } from 'vitest';
import { compileProgram, type CompileOptions, type DebugMember } from '../index';

const part = (name: string, source: string) => ({ name, kind: 'class' as const, source });
const CLASSES: CompileOptions['modules'] = [
	part('J', 'Public N As Long'),
	part('K', 'Public N As Long\nProperty Let L(x As Long)\nN = 2\nEnd Property'),
	part('Src', 'Event E(x As Long)\nSub Go(v)\nRaiseEvent E(CVar(v))\nEnd Sub'),
	part(
		'Hnd',
		'Private WithEvents s As Src\nSub Init(o As Src)\nSet s = o\nEnd Sub\nPrivate Sub s_E(x As Long)\nDebug.Print 1\nEnd Sub',
	),
];

async function run(create: typeof compileProgram, source: string, debugged: boolean) {
	const printed: string[] = [];
	const shown: (readonly DebugMember[] | undefined)[] = [];
	const program = create({
		modules: [{ name: 'M', kind: 'standard', source }, ...CLASSES],
		session: { debug: { print: (line) => printed.push(line) } },
		...(debugged
			? {
					debugger: {
						breakOnEntry: true,
						onPause: (_: unknown, inspector?: { variables(): readonly DebugMember[] }) => {
							shown.push(inspector?.variables());
							return 'stepInto' as const;
						},
					},
				}
			: {}),
	});
	const { status, ok, ...rest } = await program.run('Main');
	const error = !ok && 'error' in rest ? rest.error : undefined;
	return { printed, status, number: error?.number, line: error?.line, shown };
}

const sub = (body: string, rest: string) => `Sub Main()\n${body}\nEnd Sub\n${rest}`;
const LONG = 'Sub Q(x As Long)\nDebug.Print 1\nEnd Sub';

const same: [name: string, source: string, printed: string[], number?: number][] = [
	['text that is no number', sub('Q "abc"\nDebug.Print 2', LONG), [], 13],
	['Null', sub('Q Null', LONG), [], 94],
	['an overflow', sub('Q 70000 + 1', 'Sub Q(x As Integer)\nDebug.Print 1\nEnd Sub'), [], 6],
	['another class', sub('Q New K', 'Sub Q(x As J)\nDebug.Print 1\nEnd Sub'), [], 13],
	['a Collection item', sub('Dim c As New Collection\nc.Add "zz"\nQ (c(1))', LONG), [], 13],
	[
		'a Collection item of another class',
		sub('Dim c As New Collection\nc.Add New K\nQ (c(1))', 'Sub Q(x As J)\nDebug.Print 1\nEnd Sub'),
		[],
		438,
	],
	[
		'values printed in the type of the parameter',
		sub(
			'Q 3, True, 2.5, #1/1/2020#',
			'Sub Q(a As String, b As Integer, c As Long, d As Double)\nDebug.Print a; b; c; d\nEnd Sub',
		),
		['3-1  2  43831 '],
	],
	[
		'an event argument',
		sub('Dim s As Src, h As New Hnd\nSet s = New Src\nh.Init s\ns.Go "5"\ns.Go "zz"', ''),
		[' 1 '],
		13,
	],
];

describe('ByRef arguments of a debug build', () => {
	it.each(same)('converts %s as the ordinary build does', async (_, source, printed, number) => {
		const { shown: _shown, ...ordinary } = await run(compileProgram, source, false);
		expect(ordinary).toMatchObject({ printed, number });
		expect(await run(compileProgram, source, true)).toMatchObject(ordinary);
	});

	it('raises the error of an element read from a Variant where the ordinary build does', async () => {
		const source = sub(
			'Dim v\nv = Array("zz")\nOn Error Resume Next\nQ (v(0))\nDebug.Print Err.Number',
			LONG,
		);
		const ordinary = await run(compileProgram, source, false);
		expect(ordinary.printed).toEqual([' 13 ']);
		expect((await run(compileProgram, source, true)).printed).toEqual([' 13 ']);
	});

	it.each([
		['an expression', sub('Q 5\nQ "7"', 'Sub Q(x As Long)\nx = x + 1\nEnd Sub')],
		['a Property Let value', sub('Dim k As New K\nk.L = 5', '')],
		['a late-bound Property Let value', sub('Dim o As Object\nSet o = New K\no.L = "5"', '')],
		[
			'a Collection item',
			sub(
				'Dim c As New Collection\nc.Add 5\nQ (c(1)), c.Count',
				'Sub Q(x As Long, s As String)\nx = x + 1\nEnd Sub',
			),
		],
	])('shows %s in the type of the parameter, as the interpreter does', async (_, source) => {
		const compiled = await run(compileProgram, source, true);
		expect(compiled).toEqual(await run(createInterpreter as typeof compileProgram, source, true));
		expect(compiled.shown.flat()).toContainEqual(expect.objectContaining({ name: 'x', vt: 3 }));
	});

	it('still writes to the variable, element or field that was passed', async () => {
		const source = sub(
			'Dim i As Long, a(1) As Long, v, k As New K\nv = Array(1, 2)\nQ i\nQ a(1)\nW v(1)\nDebug.Print i; a(1); v(1)',
			'Sub Q(x As Long)\nx = x + 5\nEnd Sub\nSub W(x)\nx = x + 5\nEnd Sub',
		);
		expect((await run(compileProgram, source, true)).printed).toEqual([' 5  5  7 ']);
	});
});
