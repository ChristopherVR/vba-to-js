// for ... in and for ... of over objects, arrays, Maps, Sets and strings.
const prices = { apple: 3, pear: 5, plum: 2 };

export function main(): void {
	let total = 0;
	for (const k in prices) {
		console.log(k);
		total = total + prices[k as keyof typeof prices];
	}
	console.log('total', total);

	const xs = [10, 20, 30];
	for (const i in xs) console.log('index', i);
	for (const x of xs) console.log('item', x);

	const ages = new Map<string, number>();
	ages.set('ann', 31);
	ages.set('bob', 42);
	for (const [name, age] of ages) console.log(name, age);

	const seen = new Set<string>(['a', 'b', 'a']);
	for (const s of seen) console.log('seen', s);

	let letters = '';
	for (const c of 'abc') letters = letters + c + '.';
	console.log(letters);

	outer: for (const a of [1, 2, 3]) {
		for (const b of [1, 2, 3]) {
			if (b === 2) continue outer;
			if (a === 3) break outer;
			console.log('pair', a, b);
		}
	}
}
