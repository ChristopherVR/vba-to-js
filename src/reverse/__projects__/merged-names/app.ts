// Namespaces that add to a class, a function, an enum and another namespace.
import { Box, greet, Color, tick } from './lib';
namespace Geo {
	export const PI2 = 6.28;
	export function area(r: number) {
		return (PI2 / 2) * r * r;
	}
}
namespace Geo {
	export const circ = (r: number) => Geo.PI2 * r;
}
export function main(): void {
	console.log(
		Geo.area(2),
		Geo.circ(1),
		Box.unit().w,
		Box.sides,
		greet('bo'),
		greet.prefix,
		Color.parse('green'),
		Color[Color.parse('red')],
		Color.Green,
	);
	const o: Box.Options = { w: 3 };
	console.log(
		Box.make(o).w,
		tick(),
		tick(),
		tick.count,
		tick.reset(),
		tick.count,
		greet.log.join(),
	);
	tick.count = 9;
	console.log(tick());
}
