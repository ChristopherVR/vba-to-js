import { describe, expect, it } from 'vitest';
import { VbaProject, type VbaModuleInput } from './project';

const SHAPE: VbaModuleInput = {
	name: 'Shape',
	kind: 'class',
	source: `' The size.
Public Label As String
Public Size As Double ' in cm
`,
};

const implementer = (own: string): VbaModuleInput => ({
	name: 'Sq',
	kind: 'class',
	source: `Implements Shape
${own}
Private Property Get Shape_Size() As Double
End Property
Private Property Let Shape_Size(ByVal v As Double)
End Property
Private Property Get Shape_Label() As String
End Property
Private Property Let Shape_Label(ByVal v As String)
End Property
`,
});

const project = (own: string, main = '', methods: ReadonlySet<string> = new Set()): VbaProject =>
	new VbaProject([SHAPE, implementer(own), { name: 'M', kind: 'standard', source: main }], {
		hostGlobals: [],
		methods,
	});

describe('Public variables of an interface', () => {
	it('stay variables where the class has no such member', () => {
		const p = project('Private side As Double');
		expect(p.interfaceFields.size).toBe(0);
		expect(p.source('Shape')).toBe(SHAPE.source);
	});

	it('are properties where the class has a member of that name', () => {
		const p = project('Public Size As Long');
		expect(p.interfaceFields.get('shape')).toEqual([
			{ name: 'Size', held: null, after: 'Label', declaration: 'Public Size As Double' },
		]);
		expect(p.source('Shape')).toContain('Public Property Get Size() As Double\nEnd Property');
		// No line of the module moves.
		expect(p.source('Shape').split('\n')[1]).toBe('Public Label As String');
		expect(p.bound.diagnostics).toEqual([]);
	});

	it('keep their value where code creates an object of the interface', () => {
		const p = project(
			'Public Size As Long',
			'Sub Main()\n    Dim s As New Shape: s.Size = 2\nEnd Sub\n',
		);
		expect(p.source('Shape')).toContain('Private mSize As Double');
		expect(p.source('Shape')).toContain('    mSize = value\n');
		expect(p.bound.diagnostics).toEqual([]);
	});

	it('are properties where a procedure of the class waits', () => {
		const p = project('Private side As Double', '', new Set(['sq.shape_label']));
		expect(p.interfaceFields.get('shape')?.map((f) => f.name)).toEqual(['Label']);
	});
});
