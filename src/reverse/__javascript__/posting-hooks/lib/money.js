'use strict';
const CENTS = 100;

function toCents(x) {
	return Math.round(x * CENTS);
}

/** What a value can do, whatever it is. */
function describe(x) {
	return [typeof x.post, x.post ? 'posts' : 'plain', !x.post].join('/');
}

module.exports = {
	CENTS,
	toCents,
	describe,
	format: (cents, sign = '$') =>
		`${cents < 0 ? '-' : ''}${sign}${(Math.abs(cents) / CENTS).toFixed(2)}`,
};
