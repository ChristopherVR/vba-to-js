const BigNum = {
	add(a, b) {
		let r = '',
			c = 0;
		for (let i = a.length - 1, j = b.length - 1; i >= 0 || j >= 0 || c; i--, j--) {
			const s = (+a[i] || 0) + (+b[j] || 0) + c;
			r = (s % 10) + r;
			c = s > 9 ? 1 : 0;
		}
		return r;
	},
	mul(a, b) {
		const r = Array(a.length + b.length).fill(0);
		for (let i = a.length - 1; i >= 0; i--)
			for (let j = b.length - 1; j >= 0; j--) {
				const t = a[i] * b[j] + r[i + j + 1];
				r[i + j + 1] = t % 10;
				r[i + j] += Math.floor(t / 10);
			}
		return r.join('').replace(/^0+(?=\d)/, '');
	},
};
exports.show = function () {
	console.log(
		BigNum.add('999', '27'),
		BigNum.mul('123456789', '987654321'),
		[...'54321'].reduce((a, x) => BigNum.add(a, x + '0'), '0'),
	);
	let f = '1';
	for (let i = 2; i <= 25; i++) f = BigNum.mul(f, String(i));
	console.log(f);
};
