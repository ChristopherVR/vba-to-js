// Callbacks that look at the items around theirs, past both ends of the array.
export function main(): void {
	const a = [1, 2, 3];
	console.log(
		a.map((v, i, all) => v + (all[i + 1] ?? 0)),
		a.reduce((t, v, i, all) => t + (v < (all[i + 1] ?? 0) ? -v : v), 0),
		a.filter((v, i, all) => (all[i - 1] ?? 9) > v).length,
	);
	console.log(
		[...'abc'].map((c) => c + '!').reduce((t, v, i, all) => t + v + (all[i + 1] ?? '.'), ''),
	);
	console.log(
		[...'abc']
			.map((c) => c + '!')
			.map((v, i, all) => v + (all[i + 1] === undefined ? '.' : 'x'))
			.join(''),
	);
	console.log(
		'a b'.split(' ').findIndex((_v, i, all) => !all[i + 1]),
		'a b'.split(' ').some((_v, i, all) => all[i + 1]?.length === 1),
	);
}
