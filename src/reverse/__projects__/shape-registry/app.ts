import type { Shape } from './geometry';
import * as all from './shapes';
import { Group, shapes as known } from './shapes';
const isShape = (s: Shape | undefined): s is Shape => s !== undefined;
export function main(): void {
	const made = ['circle 1,2,3', 'rect 0 0 4', 'rect 1 1 2 5', 'star 1'].map((t) => known.make(t));
	console.log(made.map(String), known.names);
	const g = new Group(...made.filter(isShape));
	console.log(`${g}`, g.area().toFixed(2), g.bounds());
	const moved = g.move({ x: 10 });
	console.log(String(moved), moved.bounds()[0], g.bounds()[0].x);
	for (const s of moved)
		console.log(s.kind, s instanceof all.Circle ? s.r : s instanceof all.Rect ? [s.w, s.h] : null);
	console.log(new all.Rect({ x: 1, y: 1 }, 2).move({}).toString());
}
