import { expect, it } from 'vitest';
import {
	CDec,
	CInt,
	Round,
	TypeName,
	asNumericVariant,
	fromValue,
	toValue,
	variantCall,
	variantResult,
	vbAdd,
} from './index';

it('keeps the public numeric helper API native', () => {
	expect(CInt(3.5)).toBe(4);
	expect(CDec('1.25')).toBe(1.25);
	expect(Round(2.5)).toBe(2);
	expect(vbAdd(1, 2)).toBe(3);
	expect(fromValue(toValue(1))).toBe(1);
	expect(TypeName(1)).toBe('Long');
});

it('restores native result conversion after a nested call fails', () => {
	const integer = asNumericVariant(1, 'Integer');
	expect(TypeName(variantCall(() => variantResult(integer)))).toBe('Integer');
	expect(() =>
		variantCall(() => {
			throw new Error('failure');
		}),
	).toThrow('failure');
	expect(variantResult(integer)).toBe(1);
});
