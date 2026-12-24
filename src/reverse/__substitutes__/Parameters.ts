// Default, optional, rest and destructured parameters.
function greet(name: string, greeting = 'Hello', punctuation?: string): string {
	return greeting + ', ' + name + (punctuation ?? '.');
}

function scaled(value: number, factor = value * 2): number {
	return value * factor;
}

function joinAll(sep: string, ...parts: string[]): string {
	return parts.join(sep);
}

function area({ w, h }: { w: number; h: number }): number {
	return w * h;
}

function head([first, second]: [number, number, number]): number {
	return first * 10 + second;
}

function labelled(label: string, sep = '-', ...parts: number[]): string {
	return label + parts.length + sep + parts.join(sep);
}

export function main(): void {
	console.log(greet('Ann'));
	console.log(greet('Bob', 'Hi'));
	console.log(greet('Cy', 'Hey', '!'));
	console.log(scaled(3), scaled(3, 1));
	console.log(joinAll('-', 'a', 'b', 'c'), joinAll('-'));
	console.log(
		labelled('a'),
		labelled('b', '+'),
		labelled('c', '+', 1, 2),
		labelled('d', undefined, 3),
	);
	console.log(area({ w: 4, h: 5 }));
	console.log(head([7, 8, 9]));
}
