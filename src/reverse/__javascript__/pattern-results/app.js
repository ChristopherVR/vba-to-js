// What a match gives: its groups by number, and how console.log prints it.
'use strict';

function groups() {
	const y = /a/y;
	console.log(y.test('a'));
	const m = /^(\d+)(x)?$/.exec('12');
	console.log(m[1] || 0, m[2] || 0, m[3]);
	const k = Number(m[1] || 3);
	console.log(k);
	const r = 'a1b2'.match(/\d/g);
	console.log(r[1] || 0);
	const z = 'a1'.match(/(\w)(\d)/);
	console.log(z[2] || 7, z.index);
}

function unicode() {
	const y = /a/y;
	console.log(y.test('a'));
	console.log(/^(-?\d+)(?:\.(\d\d))?\s*([A-Z]{3})$/.exec('12 EUR'));
	const m = /(?<k>\w)=(?<v>\d)/u.exec('a=1');
	console.log(m, [m], { m });
	console.log(
		'ab'.match(/(a)(b)/),
		[...'a1b2'.matchAll(/([a-z])(\d)/g)].map((m) => m[1] || 'x'),
	);
}

function places() {
	const m = /(\d)-(\d)/.exec('x1-2');
	console.log(m, m.index);
}

exports.main = function () {
	groups();
	unicode();
	places();
};
