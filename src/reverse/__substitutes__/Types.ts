// Interfaces and type aliases, enums, const objects, typeof and instanceof.
type Id = string | number;

interface Shape {
	kind: string;
	size: number;
}

enum Direction {
	Up = 1,
	Down,
	Left,
}

enum Color {
	Red = 'red',
	Green = 'green',
}

const Limits = { max: 10, min: 2 };

function describe(value: unknown): string {
	if (typeof value === 'string') return 'string ' + value;
	if (typeof value === 'number') return 'number ' + value;
	if (typeof value === 'boolean') return 'boolean';
	if (typeof value === 'undefined') return 'undefined';
	if (value instanceof Map) return 'map';
	if (Array.isArray(value)) return 'array';
	return typeof value;
}

export function main(): void {
	const id: Id = 42;
	const s: Shape = { kind: 'square', size: 3 };
	console.log(id, s.kind, s.size);
	console.log(Direction.Up, Direction.Left);
	console.log(Color.Green);
	console.log(Limits.max - Limits.min);
	console.log(describe('a'), describe(1), describe(true), describe(undefined));
	console.log(describe(new Map()), describe([1]));
}
