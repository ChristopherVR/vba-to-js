import { describe, expect, it } from 'vitest';
import { tsBinding, tsName, vbaNameOf } from '../bridge/identifiers';
import { commentLines, literal, propertyKey, typeText, UnsafeOutputError } from './gate';
import { TsPrinter } from './printer';
import { CodeWriter } from './writer';

describe('the identifier gate', () => {
	it('keeps identifiers, suffixes reserved words and escapes the rest reversibly', () => {
		const names = [
			'Total',
			'ℵ',
			'_NewEnum',
			'class',
			'class_',
			'eval',
			'a b',
			'a=1;b',
			'$$x',
			'1st',
			'x$y',
		];
		for (const name of names) {
			const ts = tsName(name);
			expect(ts).toMatch(/^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u);
			expect(tsBinding(ts)).toBe(ts);
			expect(vbaNameOf(ts)).toEqual({ name, canonical: true });
		}
		expect(tsName('Total')).toBe('Total');
		expect(tsName('class')).toBe('class_');
		expect(tsName('class_')).toBe('class__');
		expect(tsName('a b')).toBe('$$a$20$b');
		// A name that only looks escaped is escaped itself.
		expect(tsName('$$x')).toBe('$$$24$$24$x');
		// The printer's gate makes any text an identifier, and leaves identifiers alone.
		expect(tsBinding('class')).toBe('class_');
		expect(tsBinding('vba_vbAdd')).toBe('vba_vbAdd');
		expect(tsBinding('a b')).toBe('$$a$20$b');
	});

	it('reports spellings no VBA name is written as', () => {
		for (const ts of ['$$x', '$$a$02$', '$$a$G$', 'class', 'host_x$', '_x', '$$']) {
			expect(vbaNameOf(ts).canonical).toBe(false);
		}
	});

	it('quotes property names that are not identifiers, and computes the special ones', () => {
		expect(propertyKey('Name')).toBe('Name');
		expect(propertyKey('a b')).toBe("'a b'");
		expect(propertyKey("a';x")).toBe("'a\\';x'");
		expect(propertyKey('__proto__', 'object')).toBe("['__proto__']");
		expect(propertyKey('constructor', 'class')).toBe("['constructor']");
	});
});

describe('the type gate', () => {
	it('accepts the types the translator writes', () => {
		for (const t of [
			"VbObject<'DAO.Recordset'>",
			'Long',
			'Ref<Long>',
			'Variant[][]',
			'Long | undefined',
			'(a: Long, ...b: Variant[]) => void',
			'[a: Long, b?: Ref<Variant>]',
			'[]',
			'Module1.Person',
		])
			expect(typeText(t)).toBe(t);
	});

	it('refuses text that could end the annotation', () => {
		for (const t of [
			"VbObject<'DAO.Recordset; x'>",
			"VbObject<'a' | b()>",
			"VbObject<'DAO.\\'x'>",
			'Long; globalThis.x = 1',
			'Long = 1',
			"Long'",
			'A>(x)(B',
			'Long\nx',
			'{ a: 1 }',
		])
			expect(() => typeText(t)).toThrow(UnsafeOutputError);
	});
});

describe('the printer', () => {
	it('splits comments at line breaks and escapes separators', () => {
		expect(commentLines(' a _\r\n b\u2028c')).toEqual([' a _', ' b\\u2028c']);
	});

	it('refuses a literal that is not one, and a line holding a line break', () => {
		expect(literal('-1.5e3')).toBe('-1.5e3');
		expect(() => literal('1; x()')).toThrow(UnsafeOutputError);
		expect(() => new CodeWriter().line('a\u2028b')).toThrow(UnsafeOutputError);
	});

	it('writes names through the gate wherever they appear', () => {
		const { code } = new TsPrinter().print(
			[
				{ kind: 'import', names: [{ name: 'a b' }], from: "./x';y" },
				{
					kind: 'var',
					keyword: 'let',
					name: 'a=b',
					type: 'Long',
					init: { kind: 'id', name: 'c;d' },
				},
				{ kind: 'labeled', label: 'l m', body: { kind: 'break', label: 'l m' } },
			],
			'M.ts',
			'M.bas',
		);
		expect(code).toBe(
			"import { $$a$20$b } from './x\\';y';\nlet $$a$3d$b: Long = $$c$3b$d;\n$$l$20$m:\nbreak $$l$20$m;\n",
		);
	});
});
