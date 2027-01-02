'use strict';
// Observables with operators, subjects, schedulers of our own and teardown.
class Observable {
	constructor(start) {
		this.start = start;
	}
	subscribe(next, error, complete) {
		const o = typeof next === 'function' || next === undefined ? { next, error, complete } : next;
		let open = true;
		const ends = [];
		const sub = {
			closed: false,
			unsubscribe() {
				if (!open) return;
				open = false;
				sub.closed = true;
				while (ends.length) ends.pop()();
			},
		};
		const observer = {
			next: (v) => {
				if (open && o.next) o.next(v);
			},
			error: (e) => {
				if (!open) return;
				if (o.error) o.error(e);
				sub.unsubscribe();
			},
			complete: () => {
				if (!open) return;
				if (o.complete) o.complete();
				sub.unsubscribe();
			},
		};
		let end;
		try {
			end = this.start(observer);
		} catch (e) {
			observer.error(e);
		}
		if (typeof end === 'function') {
			if (open) ends.push(end);
			else end();
		}
		return sub;
	}
	pipe(...ops) {
		return ops.reduce((src, op) => op(src), this);
	}
	static of(...xs) {
		return new Observable((o) => {
			xs.forEach((x) => o.next(x));
			o.complete();
		});
	}
	static merge(...all) {
		return new Observable((o) => {
			let left = all.length;
			const subs = all.map((s) =>
				s.subscribe({
					next: o.next,
					error: o.error,
					complete: () => {
						if (--left === 0) o.complete();
					},
				}),
			);
			return () => subs.forEach((s) => s.unsubscribe());
		});
	}
}
class Subject extends Observable {
	constructor() {
		super((o) => {
			this.watchers.add(o);
			return () => this.watchers.delete(o);
		});
		this.watchers = new Set();
	}
	next(v) {
		[...this.watchers].forEach((w) => w.next(v));
	}
	complete() {
		[...this.watchers].forEach((w) => w.complete());
	}
	get size() {
		return this.watchers.size;
	}
}
const lift =
	(make) =>
	(...args) =>
	(src) =>
		new Observable((o) =>
			src.subscribe({ next: o.next, error: o.error, complete: o.complete, ...make(o, ...args) }),
		);
const map = lift((o, f) => {
	let i = 0;
	return {
		next: (v) => {
			let r;
			try {
				r = f(v, i++);
			} catch (e) {
				return o.error(e);
			}
			o.next(r);
		},
	};
});
const filter = lift((o, f) => ({
	next: (v) => {
		if (f(v)) o.next(v);
	},
}));
const take = lift((o, n) => {
	let left = n;
	return {
		next: (v) => {
			if (left-- > 0) {
				o.next(v);
				if (left === 0) o.complete();
			}
		},
	};
});
const scan = lift((o, f, seed) => {
	let acc = seed;
	return { next: (v) => o.next((acc = f(acc, v))) };
});
const buffer = lift((o, n) => {
	let held = [];
	return {
		next: (v) => {
			held.push(v);
			if (held.length === n) {
				o.next(held);
				held = [];
			}
		},
		complete: () => {
			if (held.length) o.next(held);
			o.complete();
		},
	};
});
const catchWith = (f) => (src) =>
	new Observable((o) =>
		src.subscribe({
			next: o.next,
			complete: o.complete,
			error: (e) => {
				o.next(f(e));
				o.complete();
			},
		}),
	);
exports.main = function () {
	const log = [];
	const to = (tag) => ({
		next: (v) => log.push(`${tag}:${Array.isArray(v) ? '[' + v + ']' : v}`),
		error: (e) => log.push(`${tag}!${e.message}`),
		complete: () => log.push(`${tag}|`),
	});
	const flush = () => console.log(log.splice(0).join(' '));
	Observable.of(1, 2, 3, 4, 5)
		.pipe(
			filter((x) => x % 2),
			map((x, i) => x * 10 + i),
			scan((a, b) => a + b, 0),
		)
		.subscribe(to('a'));
	flush();
	Observable.of(1, 2, 3, 4, 5).pipe(buffer(2)).subscribe(to('b'));
	flush();
	const s = new Subject();
	const one = s.pipe(take(2)).subscribe(to('t')),
		two = s.subscribe((v) => log.push('p' + v));
	s.next('x');
	console.log(s.size);
	s.next('y');
	console.log(s.size, one.closed, two.closed);
	s.next('z');
	two.unsubscribe();
	two.unsubscribe();
	s.next('w');
	flush();
	console.log(s.size);
	const bad = map((x) => {
		if (x > 1) throw new Error('big ' + x);
		return x;
	});
	Observable.of(1, 2, 3).pipe(bad).subscribe(to('e'));
	Observable.of(1, 2, 3)
		.pipe(
			bad,
			catchWith((e) => `<${e.message}>`),
		)
		.subscribe(to('c'));
	flush();
	Observable.merge(Observable.of(1, 2), Observable.of('q'), s).pipe(take(4)).subscribe(to('m'));
	s.next(7);
	s.complete();
	s.next(8);
	flush();
};
