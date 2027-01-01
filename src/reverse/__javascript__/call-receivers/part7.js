function hello() {
	return 'hi ' + this.name;
}
var a = { name: 'a', greet: hello },
	b = { name: 'b', greet: hello };
exports.show = function () {
	console.log(a.greet(), b.greet());
};
