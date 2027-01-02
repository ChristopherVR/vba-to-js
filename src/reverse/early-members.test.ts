import { describe, expect, it } from 'vitest';
import { declaredFirst } from './early-members';

const text = (...lines: string[]): string => lines.join('\r\n');

describe('locals with the name of a member that is used before them', () => {
	it('are declared first', () => {
		const code = text(
			'Public attrs As Variant',
			'Public Function html() As Variant',
			"    ' What it is.",
			'    Dim items As Variant',
			'    items = Me.attrs',
			'    If True Then',
			'        Dim attrs As Long',
			'        attrs = 3',
			'    End If',
			'End Function',
		);
		expect(declaredFirst(code)).toBe(
			text(
				'Public attrs As Variant',
				'Public Function html() As Variant',
				"    ' What it is.",
				'    Dim attrs As Long',
				'    Dim items As Variant',
				'    items = Me.attrs',
				'    If True Then',
				'        attrs = 3',
				'    End If',
				'End Function',
			),
		);
	});

	it('stay where they are otherwise', () => {
		const code = text(
			'Public attrs As Variant',
			'Public Sub go()',
			'    Dim attrs As Long',
			'    attrs = Me.attrs',
			'    x.other = 1',
			'    Dim other As Long',
			'End Sub',
		);
		expect(declaredFirst(code)).toBe(code);
	});
});
