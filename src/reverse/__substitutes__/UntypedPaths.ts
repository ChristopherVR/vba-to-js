// Values of no known type: reading and storing by a path, null beside null, `in` on lists, and Sets
// spread into Math.max, Math.hypot and String.fromCharCode.
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function get(root: any, path: string, otherwise?: unknown): unknown {
	let at = root;
	for (const key of path.split('.')) {
		if (at === null || at === undefined) return otherwise;
		at = at[key];
	}
	return at === undefined ? otherwise : at;
}

function put(root: any, path: string, value: unknown): void {
	const keys = path.split('.');
	const last = keys.pop()!;
	let at: any = root;
	for (const key of keys) at = at[key] ??= {};
	at[last] = value;
}

function differences(a: Json, b: Json, path = '$'): string[] {
	if (a === b) return [];
	if (Array.isArray(a) && Array.isArray(b)) {
		const out: string[] = [];
		for (let i = 0; i < Math.max(a.length, b.length); i++) {
			const at = `${path}[${i}]`;
			if (i >= a.length) out.push(`+${at}`);
			else if (i >= b.length) out.push(`-${at}`);
			else out.push(...differences(a[i]!, b[i]!, at));
		}
		return out;
	}
	if (
		a &&
		b &&
		typeof a === 'object' &&
		typeof b === 'object' &&
		!Array.isArray(a) &&
		!Array.isArray(b)
	) {
		const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
		return [...keys].flatMap((k) => {
			if (!(k in a)) return [`+${path}.${k}`];
			if (!(k in b)) return [`-${path}.${k}`];
			return differences(a[k]!, b[k]!, `${path}.${k}`);
		});
	}
	return [`~${path}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`];
}

function same(a: unknown, b: unknown): boolean {
	return a === b;
}

export function main(): void {
	const text = '{"n":1,"list":[1,2,{"x":true}],"o":{"p":null,"q":"s"}}';
	const a: Json = JSON.parse(text);
	const b: Json = JSON.parse(text);
	console.log(differences(a, b).length);
	put(b, 'o.p', 5);
	put(b, 'new.deep.key', 1);
	put(b, 'list.2.x', false);
	for (const line of differences(a, b)) console.log(line);
	console.log(differences([1, 2], [1]), differences('a', null), differences({}, []));
	console.log(get(a, 'list.2.x'), get(a, 'list.9.x', 'none'), get(a, 'list.length'));
	console.log(get(a, 'o.q.0'), get(a, 'o.p.z', 'dflt'), get(a, 'o.q.5', '-'));

	const missing = (a as any).o.p;
	console.log(same(missing, null), same(null, null), same(missing, undefined), same(0, null));
	console.log([1, null].indexOf(null), [undefined, null].indexOf(null), [null, 2].includes(null));

	const list = ['a', 'b'];
	console.log(1 in list, 2 in list, '0' in list, 'length' in list, '2' in (a as any).list);

	const days = new Set([3, 9, 1]);
	const sizes = new Map([
		['s', 4],
		['l', 7],
	]);
	console.log(Math.max(...days), Math.min(...sizes.values()), Math.max(0, ...days, 12));
	const v = [3, 4];
	console.log(
		Math.hypot(...v),
		Math.hypot(0, ...new Set([6, 8])),
		Math.hypot(...v.map((x) => x * 2)),
	);
	const codes = [72, 105];
	console.log(String.fromCharCode(...codes, 33), String.fromCodePoint(...new Set(codes)));
}
