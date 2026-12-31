import { describe, expect, it } from 'vitest';
import { reverseModules } from '../index';

const written = (source: string) => {
	const { modules, diagnostics } = reverseModules([{ fileName: 'Lists.ts', source }]);
	return {
		code: modules[0]?.code ?? '',
		errors: diagnostics.filter((d) => d.severity === 'error').map((d) => d.message),
	};
};

describe('an array parameter that gets another array', () => {
	it('is a variable of its own from there on', () => {
		const { code, errors } = written(
			'export function f(l: number[]): number { l.push(1); l = [0]; l.push(2); return l.length; }',
		);
		expect(errors).toEqual([]);
		expect(code).toContain('ArrayPush l, 1');
		expect(code).toContain('l2 = Array(0)');
		expect(code).toContain('ArrayPush l2, 2');
		expect(code).not.toContain('ownL');
	});

	it('needs no flag when nothing changes it', () => {
		const { code } = written(
			'export function f(l: number[], c: boolean): number { if (c) l = []; return l.length; }',
		);
		expect(code).toContain('l2 = l');
		expect(code).not.toContain('ownL');
	});

	it('leaves a parameter that is only changed alone', () => {
		const { code } = written('export function f(l: number[]): void { l.push(1); l[0] = 2; }');
		expect(code).toContain('ArrayPush l, 1');
		expect(code).not.toContain('l2');
	});

	it('shows its changes to what else holds the new array', () => {
		const { code, errors } = written(
			'export function f(l: number[], m: number[]): void { l = m; l.push(1); }',
		);
		expect(errors).toEqual([]);
		expect(code).toMatch(/ArrayPush l2, 1\s+m = l2/);
	});

	it('is refused when only one of its arrays is held elsewhere', () => {
		const { errors } = written(
			'export function f(l: number[], m: number[], c: boolean): void { if (c) l = m; l.push(1); }',
		);
		expect(errors.join()).toMatch(/an array that m holds too/);
	});

	it('is an object that both share where a closure changes it', () => {
		const { code, errors } = written(
			'export function f(l: number[], c: boolean) { if (c) l = []; const f = () => l.push(1); f(); }',
		);
		expect(errors).toEqual([]);
		expect(code).toMatch(/Sub f\(ByVal l As SharedList/);
	});

	it.each([
		['a swap', '(l: number[], m: number[]) { [l, m] = [m, l]; l.push(1); }'],
		['the test of a for', '(l: number[]) { for (let i = 0; i < l.push(1) - 5; i++) l = []; }'],
	])('is refused where VBA cannot tell whose array %s changes', (_, rest) => {
		const { errors } = written(`export function f${rest}`);
		expect(errors.join()).toMatch(/use a new variable for the other array/);
	});
});
