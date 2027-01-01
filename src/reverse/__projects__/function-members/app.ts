// Functions with properties of their own: set after the function, given by Object.assign, in a local one.
import { counter, memo } from './counters';

function outer(): number {
	const inner = (x: number): number => {
		inner.calls++;
		return x * 2;
	};
	inner.calls = 0;
	inner(1);
	inner(2);
	return inner.calls;
}

export function main(): void {
	counter();
	counter(4);
	console.log(counter.total, counter.label, outer(), outer());
	counter.total = 10;
	console.log(counter(), memo(30), memo.cache.size);
}
