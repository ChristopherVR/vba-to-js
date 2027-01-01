function parseExpr(s) {
	const t = s.match(/\d+(?:\.\d+)?|[-+*/()]/g);
	let i = 0;
	const num = () => {
		const k = t[i++];
		if (k === '(') {
			const v = sum();
			i++;
			return v;
		}
		return k === '-' ? -num() : parseFloat(k);
	};
	const mul = () => {
		let v = num();
		while (t[i] === '*' || t[i] === '/') v = t[i++] === '*' ? v * num() : v / num();
		return v;
	};
	const sum = () => {
		let v = mul();
		while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + mul() : v - mul();
		return v;
	};
	return sum();
}
exports.show = function () {
	console.log(parseExpr('2 * (3 + 4) - 10 / 4'), parseExpr('-3*-2'), parseExpr('1.5+1'));
};
