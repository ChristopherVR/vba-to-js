exports.show = function () {
	const o = {
		set(k, v) {
			if (!this.m) this.m = new Map();
			this.m.set(k, v);
			return this;
		},
		size() {
			return this.m ? this.m.size : 0;
		},
	};
	console.log(o.size(), o.set('a', 1).set('b', 2).size());
};
