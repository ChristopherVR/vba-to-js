import { createInterpreter } from 'vba-interpreter';
import { vLng } from 'vba-interpreter/runtime';
import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

const original = `Attribute VB_Name = "Preserved"
Option Base 1
Option Compare Text

Public Function Measure() As Long
    Dim values(3) As Long
    Measure = LBound(values)
    If "UPPER" = "upper" Then Measure = Measure + 10
End Function
`;

it('restores module name and options after TypeScript erases all comments', async () => {
	const translation = translateModules([{ name: 'Preserved', kind: 'standard', source: original }]);
	expect(translation.diagnostics).toEqual([]);
	const source = translation.modules[0]?.code ?? '';
	// Reverse the readable TypeScript while preserving its types and erasing its comment channel.
	for (const input of [
		source,
		source.replace(/^[\t ]*\/\/.*$/gm, ''),
		source.replace(/^\/\/ @vba Option Base.*$/gm, ''),
		source.replace(/^\/\/ @vba Attribute VB_Name.*$/gm, ''),
	]) {
		const reversed = reverseModules([{ fileName: 'Renamed.ts', source: input }]);
		expect(reversed.diagnostics).toEqual([]);
		const restored = reversed.modules[0];
		expect(restored?.name).toBe('Preserved');
		expect(restored?.code.match(/^Option Base 1$/gm)).toHaveLength(1);
		expect(restored?.code.match(/^Option Compare Text$/gm)).toHaveLength(1);
		const program = createInterpreter({
			modules: [{ name: 'Preserved', kind: 'standard', source: restored?.code ?? '' }],
		});
		try {
			const outcome = await program.run('Measure');
			expect(outcome.ok).toBe(true);
			expect(outcome.value).toEqual(vLng(11));
		} finally {
			program.dispose();
		}
	}
});

it('still restores previous comment-only module headers', () => {
	const restored = reverseModules([
		{
			fileName: 'Renamed.ts',
			source:
				'// @vba Attribute VB_Name = "Legacy"\n// @vba Option Base 1\n// @vba Option Compare Text\nexport function Run(): void {}',
		},
	]);
	expect(restored.diagnostics).toEqual([]);
	expect(restored.modules[0]?.name).toBe('Legacy');
	expect(restored.modules[0]?.code).toContain('Option Base 1');
	expect(restored.modules[0]?.code).toContain('Option Compare Text');
});

it('retains class module identity and options after stripping comments', () => {
	const { modules } = translateModules([
		{
			name: 'Counter',
			kind: 'class',
			source:
				'Attribute VB_Name = "Counter"\nOption Base 0\nOption Compare Binary\nPublic Sub Reset()\nEnd Sub',
		},
	]);
	const back = reverseModules([
		{
			fileName: 'Renamed.ts',
			source: (modules[0]?.code ?? '').replace(/^[\t ]*\/\/.*$/gm, ''),
		},
	]);
	expect(back.diagnostics).toEqual([]);
	expect(back.modules[0]).toMatchObject({ name: 'Counter', kind: 'class' });
	expect(back.modules[0]?.code).toMatch(
		/Attribute VB_Name = "Counter"[\s\S]*Option Base 0\s+Option Compare Binary\s+Public Sub Reset/,
	);
});

it('writes the options of a module with fixed-length strings once', () => {
	const source = [
		'Option Explicit',
		'Option Base 1',
		'Private Type Cell',
		'    Tag As String * 3',
		'End Type',
		'Public Function Tag() As String',
		'    Dim c As Cell',
		'    Tag = c.Tag',
		'End Function',
	].join('\n');
	const { modules } = translateModules([{ name: 'Cells', kind: 'standard', source }]);
	const back = reverseModules([{ fileName: 'Cells.ts', source: modules[0]?.code ?? '' }]);
	expect(back.modules[0]?.code.match(/^Option Base 1$/gm)).toHaveLength(1);
	expect(back.modules[0]?.code.match(/^Option Explicit$/gm)).toHaveLength(1);
});
