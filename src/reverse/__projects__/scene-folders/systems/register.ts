import { register } from '.';
import { Sprite } from '../nodes/sprite';
register('grow', (s) => {
	let n = 0;
	for (const x of s.root.all())
		if (x instanceof Sprite) {
			x.w++;
			n++;
		}
	return n;
});
register('area', (s) => s.root.area());
