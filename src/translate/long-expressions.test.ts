// The time a conversion takes must grow with the length of an expression, not double with each part.
import { describe, expect, it } from 'vitest';
import { translateModules } from './index';

const PARTS = 40;

describe('long expressions', () => {
	it('converts a long sum of Variants to TypeScript', () => {
		const sum = Array.from({ length: PARTS }, () => 'v').join(' + ');
		const source = `Sub Main()\n    Dim v\n    v = 1\n    Debug.Print ${sum}\nEnd Sub\n`;
		const { modules } = translateModules([{ name: 'M', kind: 'standard', source }]);
		expect(modules).toHaveLength(1);
	});
});
