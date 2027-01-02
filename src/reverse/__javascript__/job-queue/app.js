'use strict';
// An async queue with retries, timeouts by a fake clock, and events.
const { EventEmitter } = require('events');
class Queue extends EventEmitter {
	#running = 0;
	#jobs = [];
	constructor({ limit = 2, retries = 1 } = {}) {
		super();
		this.limit = limit;
		this.retries = retries;
		this.stats = { done: 0, failed: 0 };
	}
	add(name, job, priority = 0) {
		return new Promise((resolve, reject) => {
			const at = this.#jobs.findIndex((j) => j.priority < priority);
			this.#jobs.splice(at < 0 ? this.#jobs.length : at, 0, {
				name,
				job,
				priority,
				resolve,
				reject,
				tries: 0,
			});
			this.#pump();
		});
	}
	get size() {
		return this.#jobs.length;
	}
	async #run(j) {
		try {
			const v = await j.job(j.tries++);
			this.stats.done++;
			this.emit('done', j.name, v);
			j.resolve(v);
		} catch (e) {
			if (j.tries <= this.retries) {
				this.emit('retry', j.name, j.tries);
				this.#jobs.unshift(j);
			} else {
				this.stats.failed++;
				j.reject(Object.assign(e, { job: j.name }));
			}
		} finally {
			this.#running--;
			this.#pump();
		}
	}
	#pump() {
		while (this.#running < this.limit && this.#jobs.length) {
			this.#running++;
			this.#run(this.#jobs.shift());
		}
		if (!this.#running && !this.#jobs.length) this.emit('idle', { ...this.stats });
	}
}
exports.main = async function () {
	const q = new Queue({ limit: 1 }),
		log = [];
	q.on('done', (n, v) => log.push(`${n}=${v}`)).on('retry', (n, t) => log.push(`${n}?${t}`));
	q.once('idle', (s) => log.push('idle ' + JSON.stringify(s)));
	const all = [
		q.add('a', async () => 1),
		q.add('b', (t) => {
			if (!t) throw new Error('first');
			return 'b' + t;
		}),
		q.add('c', () => Promise.reject(new RangeError('never'))),
		q.add('d', () => 4, 5),
	];
	console.log(q.size);
	const res = await Promise.allSettled(all);
	console.log(
		res.map((r) => (r.status === 'fulfilled' ? r.value : `${r.reason.name}/${r.reason.job}`)),
	);
	console.log(log.join(' '));
	console.log(await q.add('e', () => 'late'), q.stats, q.listenerCount('idle'));
	try {
		await q.add('f', () => {
			throw new Error('x');
		});
	} catch ({ message, job }) {
		console.log(message, job);
	}
};
