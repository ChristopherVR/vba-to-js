import { expect, it } from 'vitest';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const modules = [
	{
		name: 'Resize',
		kind: 'standard',
		source: `Option Explicit
Public Sub Main()
    Dim shifted As Variant
    shifted = Array(1, 2, 3)
    ReDim Preserve shifted(-1 To 1)
    Debug.Print CStr(LBound(shifted)) & "|" & CStr(UBound(shifted)) & "|" & shifted(-1) & shifted(0) & shifted(1)

    Dim grown As Variant
    grown = Array(1, 2, 3)
    ReDim Preserve grown(5 To 9)
    Debug.Print CStr(LBound(grown)) & "|" & grown(5) & grown(6) & grown(7) & "|" & CStr(IsEmpty(grown(8)))

    Dim matrix As Variant
    ReDim matrix(1 To 2, 1 To 2)
    matrix(1, 1) = 5
    matrix(2, 2) = 8
    ReDim Preserve matrix(1 To 2, 3 To 5)
    Debug.Print CStr(matrix(1, 3)) & "|" & CStr(matrix(2, 4))

    Dim typed() As Variant
    ReDim typed(1 To 3)
    On Error Resume Next
    ReDim Preserve typed(0 To 3)
    Debug.Print CStr(Err.Number) & "|" & CStr(LBound(typed))
    Err.Clear
    ReDim Preserve matrix(0 To 2, 3 To 5)
    Debug.Print CStr(Err.Number) & "|" & CStr(LBound(matrix, 1))
End Sub`,
	},
] as const;

// Native Excel captures: redim.variant.array.lower, redim.variant.array.shift and
// redim.variant.2d.shift, .2d.first and redim.typed.variant.lower in the pinned
// runtime's office-capture/expected/objects.json.
it('re-bases only the last lower bound of a Variant-held array, retaining storage order', async () => {
	const expected = ['-1|1|123', '5|123|True', '5|8', '9|1', '9|1'];
	const { result, printed, error } = await translateAndRun(modules, 'Resize', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed).toEqual(expected);
	const restored = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	expect(restored.modules[0]?.code).toContain('ReDim Preserve shifted(-1 To 1)');
	expect(await runVba(restored.modules, 'Main')).toEqual({ lines: expected, error: null });
});
