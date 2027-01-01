import { Counter, LIMIT } from './core';
export function main(): void {
	const c = new Counter();
	const log: string[] = [];
	const h = ({ from, to }: { from: number; to: number }) => {
		log.push(`${from}>${to}`);
	};
	c.on('change', h)
		.on('full', (n) => {
			log.push(`full ${n}/${LIMIT}`);
			return false;
		})
		.on('full', () => {
			log.push('never');
		});
	c.bump().bump(5);
	c.value++;
	console.log(c.off('change', h), c.off('change', h), log, c.value, c.emit('full', 7));
	c.value = 0;
	console.log(log.length, c.value);
}
