'use strict';
// A cache that keeps its entries in a linked list, a heap and a search of a path through a grid.
class Node2 {
	constructor(key, value) {
		this.key = key;
		this.value = value;
		this.prev = this.next = null;
	}
}
class LRU {
	#map = new Map();
	#head = new Node2();
	#tail = new Node2();
	static created = 0;
	constructor(max, { ttl = Infinity, now = () => 0, onEvict } = {}) {
		Object.assign(this, { max, ttl, now, onEvict });
		this.#head.next = this.#tail;
		this.#tail.prev = this.#head;
		this.stats = { hit: 0, miss: 0 };
		LRU.created += 1;
	}
	#unlink(n) {
		n.prev.next = n.next;
		n.next.prev = n.prev;
	}
	#front(n) {
		n.next = this.#head.next;
		n.prev = this.#head;
		n.next.prev = n;
		this.#head.next = n;
	}
	get size() {
		return this.#map.size;
	}
	get(k) {
		const n = this.#map.get(k);
		if (!n || n.expires <= this.now()) {
			this.stats.miss++;
			if (n) this.delete(k);
			return undefined;
		}
		this.stats.hit++;
		this.#unlink(n);
		this.#front(n);
		return n.value;
	}
	set(k, v) {
		let n = this.#map.get(k);
		if (n) {
			n.value = v;
			this.#unlink(n);
		} else {
			if (this.#map.size >= this.max) {
				const old = this.#tail.prev;
				this.delete(old.key);
				this.onEvict?.(old.key, old.value);
			}
			n = new Node2(k, v);
			this.#map.set(k, n);
		}
		n.expires = this.now() + this.ttl;
		this.#front(n);
		return this;
	}
	delete(k) {
		const n = this.#map.get(k);
		if (!n) return false;
		this.#unlink(n);
		return this.#map.delete(k);
	}
	*[Symbol.iterator]() {
		for (let n = this.#head.next; n !== this.#tail; n = n.next) yield [n.key, n.value];
	}
	memo(f) {
		return (k) => {
			const c = this.get(k);
			if (c !== undefined) return c;
			const v = f(k);
			this.set(k, v);
			return v;
		};
	}
}
const heap = (less) => {
	const a = [];
	const up = (i) => {
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (!less(a[i], a[p])) break;
			[a[i], a[p]] = [a[p], a[i]];
			i = p;
		}
	};
	const down = (i) => {
		for (;;) {
			let s = i;
			for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && less(a[c], a[s])) s = c;
			if (s === i) return;
			[a[i], a[s]] = [a[s], a[i]];
			i = s;
		}
	};
	return {
		push(x) {
			a.push(x);
			up(a.length - 1);
		},
		pop() {
			const top = a[0],
				last = a.pop();
			if (a.length) {
				a[0] = last;
				down(0);
			}
			return top;
		},
		get size() {
			return a.length;
		},
	};
};
function astar(grid, [sx, sy], [tx, ty]) {
	const key = (x, y) => `${x},${y}`,
		est = (x, y) => Math.abs(x - tx) + Math.abs(y - ty);
	const open = heap((a, b) => a.f < b.f || (a.f === b.f && a.g > b.g));
	const best = { [key(sx, sy)]: 0 },
		from = {};
	open.push({ x: sx, y: sy, g: 0, f: est(sx, sy) });
	while (open.size) {
		const { x, y, g } = open.pop();
		if (x === tx && y === ty) {
			const path = [];
			for (let k = key(x, y); k; k = from[k]) path.unshift(k);
			return path;
		}
		for (const [dx, dy] of [
			[1, 0],
			[0, 1],
			[-1, 0],
			[0, -1],
		]) {
			const nx = x + dx,
				ny = y + dy;
			if (grid[ny]?.[nx] !== '.') continue;
			const k = key(nx, ny);
			if (!(k in best) || g + 1 < best[k]) {
				best[k] = g + 1;
				from[k] = key(x, y);
				open.push({ x: nx, y: ny, g: g + 1, f: g + 1 + est(nx, ny) });
			}
		}
	}
	return null;
}
exports.main = function () {
	let t = 0;
	const gone = [];
	const c = new LRU(2, { ttl: 10, now: () => t, onEvict: (k, v) => gone.push(k + v) });
	c.set('a', 1).set('b', 2);
	c.get('a');
	c.set('c', 3);
	console.log([...c], gone, c.size, c.get('b'));
	t = 11;
	console.log(c.get('a'), c.size, c.stats, LRU.created);
	let calls = 0;
	const sq = new LRU(5).memo((n) => {
		calls++;
		return n * n;
	});
	console.log([2, 3, 2, 3].map(sq), calls);
	const q = heap((a, b) => a < b);
	[5, 1, 4, 2, 3].forEach((x) => q.push(x));
	const out = [];
	while (q.size) out.push(q.pop());
	console.log(out.join());
	console.log(
		astar(['..#.', '.#..', '....'], [0, 0], [3, 0])?.join(' '),
		astar(['.#.'], [0, 0], [2, 0]),
	);
};
