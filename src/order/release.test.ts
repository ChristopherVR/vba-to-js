import { describe, expect, it } from 'vitest';
import { releaseOrder } from './release';

const order = (list: string): string =>
	releaseOrder(list.split(' ').map((name) => ({ name })))
		.map((v) => v.name)
		.join(' ');

/** Declarations and what Excel prints for them; the rule was not fitted to these. */
const CASES: [string, string][] = [
	[
		'k0 k919 k838 k757 k676 k595 k514 k433 k352 k271 k190 k109 k28 k947 k866 k785 k704 ' +
			'k623 k542 k461 k380 k299 k218 k137 k56 k975 k894 k813 k732 k651 k570 k489 k408 k327 ' +
			'k246 k165 k84 k3 k922 k841 k760 k679 k598 k517 k436 k355 k274',
		'k299 k274 k355 k436 k517 k894 k975 k165 k246 k327 k408 k785 k866 k947 k760 k841 k922 ' +
			'k84 k137 k218 k595 k676 k757 k838 k919 k570 k651 k732 k813 k56 k598 k679 k109 k380 ' +
			'k461 k542 k623 k704 k28 k0 k489 k190 k271 k352 k433 k514 k3',
	],
	[
		'zz0 zz919 zz838 zz757 zz676 zz595 zz514 zz433 zz352 zz271 zz190 zz109 zz28 zz947 ' +
			'zz866 zz785 zz704 zz623 zz542 zz461 zz380 zz299 zz218 zz137 zz56 zz975 zz894 zz813 ' +
			'zz732 zz651 zz570 zz489 zz408 zz327 zz246 zz165 zz84 zz3 zz922 zz841 zz760 zz679 ' +
			'zz598 zz517 zz436 zz355 zz274 zz193 zz112 zz31 zz950 zz869 zz788 zz707 zz626 zz545 ' +
			'zz464 zz383 zz302 zz221',
		'zz56 zz299 zz31 zz193 zz274 zz355 zz436 zz517 zz894 zz975 zz950 zz0 zz28 zz165 zz246 ' +
			'zz327 zz408 zz785 zz866 zz947 zz221 zz302 zz760 zz841 zz922 zz3 zz788 zz869 zz137 ' +
			'zz218 zz595 zz676 zz757 zz838 zz919 zz112 zz570 zz651 zz732 zz813 zz598 zz679 zz109 ' +
			'zz380 zz461 zz542 zz623 zz704 zz84 zz489 zz383 zz464 zz545 zz626 zz707 zz190 zz271 ' +
			'zz352 zz433 zz514',
	],
];

describe('releaseOrder', () => {
	it.each(CASES)('%s', (declared, released) => {
		expect(order(declared)).toBe(released);
	});

	it.each([
		['Total', 'tOTAL'],
		['wide', 'vide'],
		['key', 'keu'],
		['é1', 'E1'],
	])('takes %s and %s for names of one group, the later first', (a, b) => {
		expect(order(`${a} ${b}`)).toBe(`${b} ${a}`);
		expect(order(`${b} ${a}`)).toBe(`${a} ${b}`);
	});
});
