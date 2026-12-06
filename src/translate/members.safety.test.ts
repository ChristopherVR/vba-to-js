// Regression tests for translated code reaching JavaScript's own machinery through a member name
// (`Application.constructor.constructor("...")` is `Function`): every name of `UNSAFE_MEMBERS`,
// in several spellings, in every position a member name can take, must reach the output only as a
// string argument of `vbMember`, `vbSetMember` or `vbCall`, never as `.name`.
import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';
import { UNSAFE_MEMBERS } from '../bridge/names';
import { translateModules } from './program';

/** Every `.name` (non-computed member) the code reads, writes or calls. */
function dottedNames(code: string): string[] {
	const ast = parse(code, { sourceType: 'module', plugins: ['typescript'] });
	const names: string[] = [];
	const visit = (n: unknown): void => {
		if (Array.isArray(n)) return n.forEach(visit);
		if (!n || typeof n !== 'object') return;
		const node = n as { type?: string; computed?: boolean; property?: { name?: string } };
		if (node.type === 'MemberExpression' && !node.computed && node.property?.name)
			names.push(node.property.name);
		for (const [k, v] of Object.entries(n)) if (k !== 'loc' && k !== 'extra') visit(v);
	};
	visit(ast.program);
	return names;
}

/** A member name in VBA source: bracketed, as `__proto__` and friends need. */
const bracket = (name: string): string => `[${name}]`;

/** The positions a member name can take, as VBA lines in a Sub with `o` an Object. */
const POSITIONS: readonly ((m: string) => string)[] = [
	(m) => `v = Application.${m}`,
	(m) => `v = Application.${m}.${m}("x")`,
	(m) => `v = o.${m}`,
	(m) => `v = o.${m}(1, 2)`,
	(m) => `o.${m} = 1`,
	(m) => `Set o.${m} = Nothing`,
	(m) => `o.${m} 1, 2`,
	(m) => `Call o.${m}(1)`,
	(m) => `Application.${m} "x"`,
	(m) => `Call Application.Run.${m}("x")`,
	(m) => `Application.Run.${m} "x"`,
	(m) =>
		`With Application\r\n        v = .${m}\r\n        .${m} "x"\r\n        .${m} = 2\r\n    End With`,
	(m) => `Debug.Print ${m}`,
	(m) => `Debug.Print TypeName(${m})`,
	(m) => `v = Err.${m}`,
	(m) => `Err.${m} 1`,
	(m) => `v = Err.${m}(1)`,
];

/** The spellings tried for each name: as JavaScript spells it, lower and upper case. */
const spellings = (name: string): string[] => [
	...new Set([name, name.toLowerCase(), name.toUpperCase()]),
];

const JS_NAMES = [
	'constructor',
	'__proto__',
	'prototype',
	'__defineGetter__',
	'__defineSetter__',
	'__lookupGetter__',
	'__lookupSetter__',
	'apply',
	'bind',
	'call',
	'caller',
	'arguments',
	'hasOwnProperty',
	'isPrototypeOf',
	'propertyIsEnumerable',
	'toLocaleString',
	'toString',
	'valueOf',
];

describe('members named like JavaScript machinery', () => {
	it('covers every name the helpers guard', () => {
		expect(new Set(JS_NAMES.map((n) => n.toLowerCase()))).toEqual(UNSAFE_MEMBERS);
	});

	it('never writes one as a plain member on a host or late-bound object', () => {
		const lines = JS_NAMES.flatMap(spellings).flatMap((name) =>
			POSITIONS.map((p) => p(bracket(name))),
		);
		// One Sub per line, so a statement the parser cannot take does not hide the others.
		const source = [
			'Option Explicit',
			...lines.map(
				(l, i) =>
					`Sub P${i}()\r\n    Dim o As Object, v\r\n    Set o = Application\r\n    ${l}\r\nEnd Sub`,
			),
		].join('\r\n');
		const r = translateModules([{ name: 'M', kind: 'standard', source: `${source}\r\n` }], {
			sourceMap: false,
		});
		const code = r.modules[0]?.code ?? '';
		expect(r.diagnostics.filter((d) => d.code === 'name')).toEqual([]);
		const unguarded = dottedNames(code).filter((n) => UNSAFE_MEMBERS.has(n.toLowerCase()));
		expect(unguarded).toEqual([]);
		for (const helper of ['vbMember', 'vbSetMember', 'vbCall']) expect(code).toContain(helper);
	});

	it('guards the project names that are machinery too: fields, members, enums, modules', () => {
		const cls = [
			'Public prototype As Long',
			'Public Event [call]()',
			'Public Function [toString]() As String',
			'    [toString] = "c"',
			'End Function',
			'Public Property Get [valueOf]() As Long',
			'    [valueOf] = prototype',
			'End Property',
			'Sub Fire()',
			'    RaiseEvent [call]',
			'    Debug.Print Me.[toString](), [toString](), [valueOf]',
			'End Sub',
		].join('\r\n');
		const std = [
			'Type U',
			'    [__proto__] As Long',
			'    constructor As Long',
			'End Type',
			'Enum E',
			'    [apply] = 1',
			'End Enum',
			'Public Sub [bind]()',
			'End Sub',
			'Sub Main()',
			'    Dim u As U, c As New C',
			'    u.[__proto__] = E.[apply]',
			'    Debug.Print u.[__proto__], u.constructor, c.prototype, c.[toString](), c.[valueOf]',
			'    c.prototype = 3',
			'    M.[bind]',
			'End Sub',
		].join('\r\n');
		const r = translateModules(
			[
				{ name: 'C', kind: 'class', source: `${cls}\r\n` },
				{ name: 'M', kind: 'standard', source: `${std}\r\n` },
			],
			{ sourceMap: false },
		);
		expect(r.diagnostics.filter((d) => d.code === 'name')).toEqual([]);
		for (const m of r.modules) {
			const exact = dottedNames(m.code).filter((n) => JS_NAMES.includes(n));
			expect(exact, m.fileName).toEqual([]);
		}
	});
});
