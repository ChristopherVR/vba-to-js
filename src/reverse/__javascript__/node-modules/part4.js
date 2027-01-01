const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('util');
exports.show = function () {
	const t = (f) => {
		try {
			f();
			return 'ok';
		} catch (e) {
			return e.name + ' ' + e.code + ' ' + e.message.split('\n')[0];
		}
	};
	console.log(
		t(() => assert.equal('a', 'b', 'no')),
		t(() => assert(0, 'zero')),
		t(() => assert.deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })),
		t(() => assert.notEqual(1, 1, new RangeError('mine'))),
		isDeepStrictEqual([1, 2], [1, 3]),
		t(() => assert.throws(() => 1, 'x')),
		t(() => assert.match('abc', /b/)),
	);
};
