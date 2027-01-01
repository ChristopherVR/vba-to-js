const pq = {
	h: [],
	push(v, p) {
		this.h.push({ v, p });
		let i = this.h.length - 1;
		while (i > 0) {
			const q = (i - 1) >> 1;
			if (this.h[q].p <= this.h[i].p) break;
			[this.h[q], this.h[i]] = [this.h[i], this.h[q]];
			i = q;
		}
	},
	pop() {
		const top = this.h[0],
			last = this.h.pop();
		if (this.h.length) {
			this.h[0] = last;
			let i = 0;
			for (;;) {
				let m = i;
				for (const c of [2 * i + 1, 2 * i + 2])
					if (c < this.h.length && this.h[c].p < this.h[m].p) m = c;
				if (m === i) break;
				[this.h[m], this.h[i]] = [this.h[i], this.h[m]];
				i = m;
			}
		}
		return top?.v;
	},
};
exports.show = function () {
	['d', 'a', 'c', 'b'].forEach((v) => pq.push(v, v.charCodeAt(0)));
	console.log(pq.pop(), pq.pop(), pq.pop(), pq.pop(), pq.pop());
};
