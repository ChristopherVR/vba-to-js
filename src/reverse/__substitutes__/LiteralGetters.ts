// Object literals with getters and setters: their types, JSON, keys and what they share.
const temp = {
	c: 20,
	get f() {
		return (this.c * 9) / 5 + 32;
	},
	set f(v: number) {
		this.c = ((v - 32) * 5) / 9;
	},
};
function temperature(): void {
	console.log(temp.f);
	temp.f = 212;
	console.log(temp.c);
}
function makeCounter(start: number) {
	let n = start;
	return {
		get value() {
			return n;
		},
		inc() {
			n++;
			return this;
		},
		reset: () => {
			n = start;
		},
	};
}
function counter(): void {
	const c = makeCounter(5);
	c.inc().inc();
	console.log(c.value);
	c.reset();
	console.log(c.value);
}
interface Shape {
	readonly area: number;
	name: string;
}
const sq = (s: number): Shape => ({
	name: 'sq',
	get area() {
		return s * s;
	},
});
function shapes(): void {
	const all: Shape[] = [sq(2), sq(3)];
	console.log(
		all.map((a) => a.name + a.area).join(),
		all.reduce((t, { area }) => t + area, 0),
	);
	const o = {
		get half() {
			return 0.5;
		},
		x: 1,
	};
	console.log(o.half + o.x, JSON.stringify(o), Object.keys(o).join());
}
export function main(): void {
	temperature();
	counter();
	shapes();
}
