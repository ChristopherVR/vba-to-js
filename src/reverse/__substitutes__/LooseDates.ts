// Dates whose type is not said, in arithmetic; methods that give something only in a class below.
function days(from: any, to: any): number {
	return Math.round((to - from) / 864e5);
}

class Shape {
	area() {
		throw new Error('abstract');
	}
	text(): string {
		return `area ${this.area()}`;
	}
}

class Square extends Shape {
	constructor(private readonly side: number) {
		super();
	}
	override area() {
		return this.side ** 2;
	}
}

export function main(): void {
	const [start, end] = [new Date(2024, 0, 1), new Date(2024, 2, 1)];
	console.log(days(start, end), days(0, 864e5), days(start.getTime(), end));
	const all: any[] = [end, start];
	all.sort((a, b) => a - b);
	console.log(all.map((d) => d.getMonth()).join());
	const event: any = { at: start };
	console.log(
		event.at * 1 === start.getTime(),
		(event.at / 1000) * 1000 - start.getTime(),
		event.at - start.getTime(),
		(end as any) - event.at > 1000,
	);
	console.log(new Square(3).text());
	try {
		new Shape().text();
	} catch (e) {
		console.log((e as Error).message);
	}
	console.log(
		Object.fromEntries(
			new Map([
				['a', 1],
				['b', 2],
			]),
		),
	);
}
