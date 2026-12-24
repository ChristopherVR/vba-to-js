// JSON.stringify and JSON.parse.
interface Item {
	name: string;
	tags: string[];
	size?: number;
}
export function main(): void {
	const o = {
		a: 1,
		b: [1, 'x', true, null],
		c: { d: 0.5, e: -0.25, f: undefined },
		'q"\n': 'é\t\\',
	};
	console.log(JSON.stringify(o));
	console.log(JSON.stringify(o, null, 2));
	console.log(
		JSON.stringify([]),
		JSON.stringify({}),
		JSON.stringify('s'),
		JSON.stringify([undefined]),
		JSON.stringify([[], {}], null, '\t'),
	);
	const p = JSON.parse(
		'{"name": "n", "tags": ["x", "y"], "deep": {"k": [1.5, -2e3, false, null]}, "u": "\\u0041\\n"}',
	);
	console.log(p.name, p.tags[1], p.tags.length, p.deep.k[1], p.deep.k[3] === null, p.u);
	const item: Item = JSON.parse('{"name":"z","tags":["t"]}');
	console.log(item.name, item.tags.length, item.size === undefined, JSON.stringify(item));
	const list = JSON.parse('[1, 2, 3]') as number[];
	console.log(list.map((x) => x * 2).join(','), JSON.parse(' 12 '), JSON.parse('"a"'));
	for (const bad of ['{', '[1,]', '{"a" 1}', '01', 'nul', '"a', '1 2', '-', '1.', '']) {
		try {
			JSON.parse(bad);
			console.log('ok', bad);
		} catch {
			console.log('bad', bad);
		}
	}
	const copy = JSON.parse(JSON.stringify(o));
	copy.a = 2;
	console.log(o.a, copy.a);
}
