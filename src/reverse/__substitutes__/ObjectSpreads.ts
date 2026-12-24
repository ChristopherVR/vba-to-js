// `{ ...a, x: 1, ...b }`: what comes later wins, and everything runs from left to right.

let log = '';
function item(name: string, v: number): number {
	log += name;
	return v;
}
function part(name: string, x: number): { x: number; z?: number } {
	log += name;
	return { x };
}

export function main(): void {
	const a: Record<string, number> = { x: 1, y: 2 };
	const b: Record<string, number> = { x: 10, z: 30 };
	const text = (o: object): string => JSON.stringify(o);
	console.log(text({ ...a, x: 5 }), text({ x: 5, ...a }), text({ ...a, x: 5, ...b }));
	console.log(text({ x: 0, ...a, y: 7, ...b, z: 8 }), text({ ...a, ...b }), text({ ...a }));
	const o = { p: item('p', 1), ...part('q', 2), r: item('r', 3), ...part('s', 4), x: item('t', 5) };
	console.log(text(o), log);
	const c = { ...a, n: a['x']!++, ...a, m: ++a['y']! };
	console.log(text(c), text(a));
	const more: Record<string, number> = a['x']! > 1 ? { big: 1, w: 0 } : {};
	console.log(text({ v: 1, ...more, w: 2 }));
	const key: string = 'x';
	console.log(text({ [key]: 1, ...b, [key + 'y']: 2, ...part('u', 3) }));
	const list = [{ w: 1 }, { w: 2 }].map((e, i) => ({ i, ...e, x: e.w + i }));
	console.log(list.map((e) => text(e)).join(' '), text(b));
}
