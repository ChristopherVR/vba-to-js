const cache = {};
function fib(n) {
	return n in cache ? cache[n] : (cache[n] = n < 2 ? n : fib(n - 1) + fib(n - 2));
}
exports.show = function () {
	console.log(fib(30), Object.keys(cache).length, Object.keys(cache).slice(0, 3));
	delete cache[5];
	console.log(5 in cache, cache[5], cache[6]);
};
