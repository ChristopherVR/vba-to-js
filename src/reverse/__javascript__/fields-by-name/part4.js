const q = [];
const push = (v) => q.push(v);
function drain() {
	const out = [];
	while (q.length) out.push(q.shift());
	return out;
}
exports.show = function () {
	push(1);
	push(2);
	console.log(q, drain(), q.length, push(5), q);
};
