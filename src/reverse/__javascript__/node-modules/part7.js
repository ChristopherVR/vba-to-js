const { strict: assert } = require('assert');
exports.show = function () {
	const t = (f) => {
		try {
			f();
			return 'ok';
		} catch (e) {
			return e.message.split('\n')[0];
		}
	};
	console.log(
		t(() => assert.equal(1, '1')),
		t(() => assert.deepEqual({ a: 1 }, { a: 2 })),
	);
};
