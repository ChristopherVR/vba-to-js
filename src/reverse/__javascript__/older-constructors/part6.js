class A {}
const D = { a: 1, l: [1] };
A.defaults = D;
class B extends A {}
B.extra = D.a + 1;
A.count = 0;
const list = [A, B];
A.list = list.length;
exports.show = function () {
	console.log(A.defaults, B.extra, A.list, A.count);
	A.count += 2;
	console.log(A.count);
	A.defaults.a = 9;
	console.log(D.a);
};
