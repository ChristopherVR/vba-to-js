// Timers run by their time, then in the order they were set, once the running code has ended.
export async function main(): Promise<void> {
	setTimeout(() => console.log('late'), 150);
	setTimeout((name: string) => console.log('soon', name), 5, 'x');
	const never = setTimeout(() => console.log('never'), 10);
	clearTimeout(never);
	let ticks = 0;
	const timer = setInterval(() => {
		ticks++;
		console.log('tick', ticks);
		if (ticks === 2) clearInterval(timer);
	}, 10);
	queueMicrotask(() => console.log('job'));
	console.log('first');
	await new Promise<void>((resolve) => setTimeout(resolve, 400));
	console.log('last', ticks);
}
