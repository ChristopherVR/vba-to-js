const tokens = (s) => [...s.matchAll(/\s*(\d+|[-+*\/()])/g)].map((m) => m[1]);
const evalRpn = (t) => {
	const st = [];
	for (const x of t) {
		if (/\d/.test(x)) st.push(+x);
		else {
			const b = st.pop(),
				a = st.pop();
			st.push({ '+': a + b, '-': a - b, '*': a * b, '/': a / b }[x]);
		}
	}
	return st[0];
};

exports.show = function () {
	console.log(tokens('12+(3*4)'), evalRpn(['2', '3', '+', '4', '*']));
};
