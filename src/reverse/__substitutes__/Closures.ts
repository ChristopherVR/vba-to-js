// Function values: a hoisted procedure when nothing is captured, a closure object when it is.
const twice = (f: (n: number) => number, n: number): number => f(f(n));

function makeCounter(): () => number {
	let count = 0;
	return () => {
		count = count + 1;
		return count;
	};
}

export function main(): void {
	const inc = (n: number): number => n + 1;
	console.log(twice(inc, 5));

	let step = 10;
	const add = (n: number): number => n + step;
	console.log(twice(add, 1));
	step = 100;
	console.log(add(1));

	const counter = makeCounter();
	counter();
	counter();
	console.log('count', counter());

	const fns: Array<() => number> = [];
	for (let i = 0; i < 3; i++) fns.push(() => i * i);
	console.log(fns.map((f) => f()).join(','));

	const answer = (() => {
		const a = 6;
		return a * 7;
	})();
	console.log(answer);

	function shout(s: string): string {
		return s.toUpperCase() + '!';
	}
	const say = shout;
	console.log(say('hi'));
}
