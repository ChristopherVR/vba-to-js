// VBA that holds objects of the host, to TypeScript and back: a `Set` stays one. Without it the
// statement writes the value of the object, in Excel the cell of a Range, and raises no error.
import { describe, expect, it } from 'vitest';
import { translateModules, type VbaModuleInput } from '../translate';
import { reverseModules } from './index';

const back = (...modules: VbaModuleInput[]): string[] => {
	const { modules: made } = translateModules(modules);
	const { modules: out } = reverseModules(
		made.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	return out.flatMap((m) => m.code.split(/\r?\n/).map((l) => l.trim()));
};

const standard = (source: string): VbaModuleInput => ({ name: 'M', kind: 'standard', source });

describe('objects of the host', () => {
	it.each([
		[
			'a Variant',
			'Dim v\nSet v = Selection\nv = Selection',
			['Set v = Selection', 'v = Selection'],
		],
		['an item', 'Dim a(1)\nSet a(0) = ActiveCell', ['Set a(0) = ActiveCell']],
		['a constant', 'Dim v\nv = xlUp', ['v = xlUp']],
		['a property of the host', 'ActiveCell.Value = ActiveCell', ['ActiveCell.Value = ActiveCell']],
	])('keeps the kind of store into %s', (_, body, lines) => {
		const out = back(standard(`Sub Main()\n${body}\nEnd Sub`));
		expect(out).toEqual(expect.arrayContaining(lines));
	});

	it('returns an object from a function without a type', () => {
		const out = back(standard('Function Pick()\nSet Pick = ActiveSheet\nEnd Function'));
		expect(out).toContain('Set Pick = ActiveSheet');
	});

	it('stores into a field of a class and of a record in a With', () => {
		const out = back(
			standard(
				[
					'Private Type T: Area As Range: End Type',
					'Private all() As T',
					'Function At(k) As Long',
					'End Function',
					'Sub Main()',
					'Dim c As New K, cell As Range',
					'Set c.V = Selection',
					'With all(At(1))',
					'Set .Area = Union(.Area, cell)',
					'End With',
					'End Sub',
				].join('\n'),
			),
			{ name: 'K', kind: 'class', source: 'Public V As Variant' },
		);
		expect(out).toContain('Set c.V = Selection');
		expect(out).toContain('Set .Area = Union(.Area, cell)');
	});

	it('hands on a variable that may be a name of the host', () => {
		const out = back(
			standard('Sub Main()\nCall Take((i), s)\nEnd Sub\nSub Take(a, b)\nb = a\nEnd Sub'),
		);
		expect(out).toContain('Take (i), s');
	});

	it('stores into an item of what a function gives', () => {
		const out = back(
			standard(
				'Function D(Optional k) As Object\nEnd Function\nSub Main()\nD()("v") = 3\nSet D()("c") = D\nEnd Sub',
			),
		);
		expect(out).toContain('D()("v") = 3');
		expect(out).toContain('Set D()("c") = D');
	});
});
