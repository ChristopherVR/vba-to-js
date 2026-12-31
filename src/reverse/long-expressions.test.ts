// The time a conversion takes must grow with the length of an expression, not double with each part.
import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';

const PARTS = 40;

describe('long expressions', () => {
	it('converts a long chain of calls to VBA', () => {
		const calls = Array.from({ length: PARTS }, (_, i) => `.set('k${i}', ${i})`).join('');
		const source = `class Box { v: Record<string, number> = {}; set(k: string, n: number): this { this.v[k] = n; return this; } }
export function run(): void { const b = new Box()${calls}; console.log(b.v['k1']); }`;
		const { modules } = reverseModules([{ fileName: 'app.ts', source }]);
		expect(modules.find((m) => m.name === 'app')?.code).toContain(`"k${PARTS - 1}", ${PARTS - 1}`);
	});
});
