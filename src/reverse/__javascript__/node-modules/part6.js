const assert = require('assert');
function test(name, fn) {
	try {
		fn();
		console.log('ok', name);
	} catch (e) {
		console.log('FAIL', name, e.message.split('\n')[0]);
	}
}
const sum = (...n) => n.reduce((a, b) => a + b, 0);
exports.show = function () {
	test('adds', () => assert.equal(sum(1, 2), 3));
	test('bad', () => assert.equal(sum(1), 2));
	test('deep', () => {
		assert.deepStrictEqual([1, { a: 1 }], [1, { a: 2 }]);
	});
};
