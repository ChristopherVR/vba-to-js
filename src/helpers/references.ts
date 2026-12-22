import { TerminationQueue, type Counted } from 'vba-interpreter/runtime';
import { find, read } from './lookup';

// A native Collection already keeps item counts in its runtime store.
export const containers = new WeakMap<object, Counted>();
export const queues: TerminationQueue<Instance>[] = [];

/** Native adapters are stable across array, collection and dictionary access. */
export class Instance implements Counted {
	refs = 0;
	finished = false;
	constructor(readonly target: object) {}
	retain(): void {
		this.refs++;
	}
	release(): void {
		if (this.refs > 0 && --this.refs === 0 && !this.finished) queues.at(-1)?.push(this, 0);
	}
	escape(): void {
		this.finished = true;
	}
	terminate(): void {
		if (this.finished || this.refs) return;
		this.finished = true;
		const key = find(this.target, ['Class_Terminate']);
		if (!key) return;
		const hook = read(this.target, key);
		if (typeof hook === 'function') Reflect.apply(hook, this.target, []);
	}
}

/** Runs the Class_Terminate of an object nothing refers to, when it may wait. */
export async function terminateAsync(instance: Instance): Promise<void> {
	if (instance.finished || instance.refs) return;
	instance.finished = true;
	const key = find(instance.target, ['Class_Terminate']);
	const hook = key && read(instance.target, key);
	if (typeof hook === 'function') await Reflect.apply(hook, instance.target, []);
}
