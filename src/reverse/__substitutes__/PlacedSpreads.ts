// A tuple spread into a method of the library, whose arguments each have their place.
type Pair = [string, number];

class Stock {
	private readonly counts = new Map<string, number>();
	put(...pair: Pair): this {
		this.counts.set(...pair);
		return this;
	}
	get total(): number {
		return [...this.counts.values()].reduce((a, b) => a + b, 0);
	}
}

export function main(): void {
	const pairs: Pair[] = [
		['pen', 2],
		['ink', 5],
	];
	const stock = new Stock();
	for (const p of pairs) stock.put(...p);
	console.log(stock.total);
	const counts = new Map<string, number>();
	pairs.forEach((p) => counts.set(...p));
	console.log(counts.size, counts.get('ink'));
	const left = ['a', 'b'];
	const taken = new Set<string>();
	taken.add(...(left.splice(0, 1) as [string]));
	console.log([...taken].join(), left.join());
	const day = [2024, 1, 29] as const;
	console.log(new Date(...day).getDate(), new Date(Date.UTC(...day)).toISOString());
	const part: [number, number] = [1, 3];
	console.log('hello'.slice(...part), [1, 2, 3, 4].slice(...part).join());
}
