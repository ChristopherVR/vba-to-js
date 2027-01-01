// Locals named like a function or a constant of the file, where the procedure uses both.
const size = 9;
const label = 'outer';
let hits = 0;

function work(n = 1): number {
	return n * 4;
}

class Gauge {
	constructor(readonly size: number) {}

	show(): string {
		const before = `${this.size}/${size}`;
		{
			const size = this.size + 1;
			return `${before}/${size}`;
		}
	}
}

function pack(flag: boolean): { size: number; label: string } {
	if (flag) {
		const size = work();
		const label = 'inner';
		return { size, label };
	}
	return { size, label };
}

function unpack(): string {
	const before = size + label.length;
	const read = ({ size, label = 'none' }: { size: number; label?: string }): string =>
		`${size}${label}`;
	return [before, read({ size: 1 }), read(pack(true)), read(pack(false))].join(' ');
}

export function main(): void {
	console.log(work(), size);
	{
		const work = { limit: 1 };
		const size = 2;
		console.log(work.limit, size);
	}
	for (const work of [1, 2]) console.log(work);
	if (work(2) > 3) {
		let work = 'x';
		work += 'y';
		console.log(work);
	}
	hits++;
	const count = [1, 2, 3].map((hits) => hits * 2).reduce((size, n) => size + n, hits);
	console.log(count, hits, size);
	console.log(new Gauge(3).show(), unpack(), pack(false).label);
}
