import { expect, it } from 'vitest';
import { translateAndRun } from '../translate/test-support/run';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const modules = [
	{
		name: 'IShape',
		kind: 'class',
		source: ['Option Explicit', 'Public Function Area() As Long', 'End Function'].join('\n'),
	},
	{
		name: 'CSquare',
		kind: 'class',
		source: [
			'Option Explicit',
			'Implements IShape',
			'Private Function IShape_Area() As Long',
			'    IShape_Area = 4',
			'End Function',
		].join('\n'),
	},
	{
		name: 'Kinds',
		kind: 'standard',
		source: [
			'Option Explicit',
			'Public Sub Main()',
			'    Dim square As CSquare, shape As IShape, value As Object, missing As Object',
			'    Set square = New CSquare',
			'    Set shape = square',
			'    Set value = square',
			'    Debug.Print CStr(TypeOf square Is CSquare)',
			'    Debug.Print CStr(TypeOf square Is IShape)',
			'    Debug.Print CStr(TypeOf shape Is CSquare)',
			'    Debug.Print CStr(TypeOf value Is IShape)',
			'    Set value = New Collection',
			'    Debug.Print CStr(TypeOf value Is IShape)',
			'    On Error Resume Next',
			'    Debug.Print CStr(TypeOf missing Is CSquare)',
			'    Debug.Print CStr(Err.Number)',
			'End Sub',
		].join('\n'),
	},
] as const;

it('preserves TypeOf with project classes, interfaces, and Nothing through translation and reversal', async () => {
	const expected = ['True', 'True', 'True', 'True', 'False', '91'];
	const { result, printed, error } = await translateAndRun(modules, 'Kinds', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed).toEqual(expected);

	const standalone = translateModules(modules);
	expect(standalone.diagnostics).toEqual([]);
	expect(standalone.modules.find((m) => m.fileName === 'Kinds.ts')?.code).toContain(
		"from './vba-helpers.js'",
	);
	const reversed = reverseModules(
		standalone.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(reversed.diagnostics).toEqual([]);
	expect(await runVba(reversed.modules, 'Main')).toEqual({ lines: expected, error: null });
});
