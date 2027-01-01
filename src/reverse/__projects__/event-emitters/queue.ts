import { EventEmitter } from 'node:events';
interface Job {
	id: number;
	ms: number;
}
class Queue extends EventEmitter {
	private readonly jobs: Job[] = [];
	add(job: Job): this {
		this.jobs.push(job);
		this.emit('added', job);
		return this;
	}
	run(): void {
		for (const j of this.jobs.splice(0)) {
			this.emit('start', j.id);
			this.emit('done', j.id, j.ms * 2);
		}
		this.emit('idle');
	}
}
export function queued(): void {
	const q = new Queue();
	const seen: string[] = [];
	const onStart = (id: number): void => {
		seen.push('s' + id);
	};
	q.on('start', onStart);
	q.once('added', (j: Job) => seen.push('a' + j.id));
	q.on('done', (id: number, ms: number) => {
		seen.push(id + ':' + ms);
		if (id === 1) q.off('start', onStart);
	});
	q.add({ id: 1, ms: 5 }).add({ id: 2, ms: 6 });
	q.run();
	console.log(seen, q.emit('nothing'), q.listenerCount('done'), q.eventNames());
	try {
		q.emit('error', new Error('bad'));
	} catch (e) {
		console.log((e as Error).message);
	}
}
