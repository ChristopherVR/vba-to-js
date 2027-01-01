class T {
	run() {
		this.before && this.before();
		return this.body();
	}
}
class U extends T {
	body() {
		return 'u';
	}
}
class V extends U {
	before() {
		console.log('before');
	}
}
exports.show = function () {
	console.log(new U().run(), new V().run());
};
