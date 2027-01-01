import { LEVELS, format, logger, type Entry } from './log';
import * as memo from './memo';
export function main(): void {
	const seen: Entry[] = [];
	let clock = 0;
	const log = logger(
		[
			(e) => seen.push(e),
			(e) => {
				if (e.level === 'error') console.log('!!', e.text);
			},
		],
		'info',
		() => (clock += 5),
	);
	log.debug('hidden');
	log.info('start {app}', { app: 'demo' });
	log.child({ user: 'ann' }).warn('{user} did {what} {nope}', { what: 42 });
	log.error('failed');
	console.log(seen.map(format).join('\n'));
	console.log(JSON.stringify(seen[1]), LEVELS.length);
	const slow = memo.memoize((a: number, b: number) => {
		clock++;
		return a ** b;
	});
	console.log(slow.call(2, 10), slow.call(2, 10), slow.call(3, 2), slow.stats(), clock);
	slow.clear();
	console.log(slow.stats().size);
	console.log(
		memo.pipe<number>(
			(x) => x + 1,
			(x) => x * 2,
		)(4),
		memo.pipe<string>()('same'),
		memo.pipe(
			(s: string) => s.trim(),
			(s) => s.toUpperCase(),
		)('  hi '),
	);
	const g = memo.groupBy(['apple', 'avocado', 'bean', 'cherry', 'corn'], (w) => w[0]!);
	console.log(
		g,
		Object.entries(g)
			.map(([k, v]) => k + v.length)
			.join(),
	);
	const tick = memo.debounceCount(3);
	console.log([1, 2, 3, 4, 5, 6].map(() => tick()));
}
