import { describe, expect, it } from 'vitest';
import { MANGLED, NameMangler, sanitize } from './names';

describe('NameMangler', () => {
	it('keeps VBA names out of the JavaScript namespace', () => {
		const m = new NameMangler();
		for (const name of [
			'constructor',
			'__proto__',
			'eval',
			'globalThis',
			'Function',
			'require',
			'this',
			'import',
		]) {
			const id = m.mint('local', name);
			expect(id.name).toMatch(MANGLED);
			expect(id.name.startsWith('v_')).toBe(true);
		}
	});

	it('is case-insensitive and unique per scope chain', () => {
		const m = new NameMangler();
		const a = m.mint('local', 'Total');
		const b = m.mint('local', 'TOTAL');
		expect(a.name).toBe('v_total');
		expect(b.name).toBe('v_total_2');
		const child = m.child();
		expect(child.mint('local', 'total').name).toBe('v_total_3');
		expect(m.mint('proc', 'Main', 'Module 1').name).toBe('p_module$00201_main');
	});

	it('encodes characters outside identifiers', () => {
		expect(sanitize('Größe')).toBe('gr$00f6$00dfe');
		expect(sanitize('')).toBe('$');
	});
});
