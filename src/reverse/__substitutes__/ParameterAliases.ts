// An array parameter that gets an array something else holds too, which then sees its changes.
class Box {
	items: number[] = [1];
}

const store: number[] = [1];
const rec: Record<string, number[]> = { k: [1] };

function ofModule(l: number[]): number {
	l = store;
	l.push(1);
	return l.length;
}

function ofField(l: number[], b: Box): number {
	l.push(7);
	l = b.items;
	l.push(8);
	return l.length;
}

function ofRecord(l: number[]): number {
	l = rec['k']!;
	l.push(8);
	return l.length;
}

function ofOther(l: number[], m: number[]): number {
	l = m;
	l.push(5);
	return m.length;
}

function maybeOwn(l: number[], fresh: boolean): number {
	if (fresh) l = [0];
	l.push(6);
	return l.length;
}

export function main(): void {
	const a = [1];
	const b = new Box();
	const m = [3];
	console.log(ofModule(a), a.join(), store.join());
	console.log(ofField(a, b), a.join(), b.items.join());
	console.log(ofRecord(a), a.join(), rec['k']!.join());
	console.log(ofOther(a, m), a.join(), m.join());
	// The caller has a second name for its array, and arrays in fields.
	const again = a;
	let n = maybeOwn(a, true);
	console.log(n, a.join(), again.join());
	n = maybeOwn(a, false);
	console.log(n, a.join(), again.join());
	console.log(maybeOwn(b.items, true), b.items.join());
	console.log(maybeOwn(b.items, false), b.items.join());
}
