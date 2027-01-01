class Pt {
	constructor(...a) {
		['x', 'y', 'z'].forEach((k, i) => {
			this[k] = a[i] ?? 0;
		});
	}
	len() {
		return Math.hypot(this.x, this.y, this.z);
	}
}
exports.show = function () {
	console.log(new Pt(3, 4).len(), new Pt(1), Object.keys(new Pt()), JSON.stringify(new Pt(1, 2)));
};
