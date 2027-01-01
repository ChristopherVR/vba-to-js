import { Cache } from './lib';
export function main(): void {
	const c = new Cache<number>();
	const seen: string[] = [];
	const off = c.on('change', ({ key, value }) => seen.push(`${key}=${value}`));
	c.once('change', (e) => console.log('first', e.key));
	c.set('a', 1);
	c.set('b', 2);
	c.get('a');
	c.get('a');
	c.get('b');
	c.set('c', 3);
	console.log(c.keys, c.get('b'), c.get('a'));
	off();
	c.set('a', 9);
	console.log(seen.join(), c.get('a'));
	c.on('clear', ({ count }) => console.log('cleared', count));
	c.clear();
	console.log(c.keys.length, c.emit('clear', { count: 7 }));
}
