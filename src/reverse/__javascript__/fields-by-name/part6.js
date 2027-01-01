const sorted = (xs) => xs.sort((a, b) => a - b);
const xs = [3, 1, 2];
exports.show = function () {
	console.log(xs, sorted(xs), xs.length);
	console.log(xs.slice(), xs.reverse(), xs);
	let s = 'a';
	const g = () => {
		s += 'b';
		return s;
	};
	console.log(s, g(), s);
};
