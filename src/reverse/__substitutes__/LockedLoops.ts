// Loops that are left early or change the array they walk, which For Each would keep locked.
function firstOver(rows: number[][], limit: number): string {
	let log = '';
	for (const row of rows) {
		try {
			for (const n of row) {
				if (n > limit) return `${log}found ${n}`;
				if (n < 0) throw new Error(`bad ${n}`);
			}
		} catch (e) {
			log += `${(e as Error).message};`;
		} finally {
			log += 'row;';
		}
	}
	return `${log}none`;
}

export function main(): void {
	const grid = [
		[1, 2, 3],
		[4, 5, 6],
	];
	rows: for (const row of grid) {
		for (const n of row) {
			if (n % 2 === 0) continue rows;
			console.log('odd', n);
		}
	}
	const ages: Record<string, number> = { ann: 1, bob: 2 };
	const names = new Set(['x', 'y']);
	const pairs = new Map<string, number[]>([
		['p', [1, 2]],
		['q', [3, 4]],
	]);
	turns: for (let i = 0; i < 3; i++) {
		for (const k in ages) {
			if (k === 'bob') break;
			console.log(i, k);
		}
		for (const s of names) {
			if (s === 'y') continue turns;
			for (const [k, list] of pairs) {
				if (k === 'q' && i > 0) continue turns;
				console.log(i, s, k, list.join('+'));
			}
		}
	}
	let queue = [3];
	for (const n of queue) if (n > 0) queue.push(n - 1);
	console.log(queue.join(','));
	for (const n of queue) {
		queue = queue.filter((m) => m !== n);
	}
	console.log(queue.length);
	console.log(firstOver([[1, -2, 3], [5], [-1], [9]], 6));
	console.log(firstOver([[1], [-7, 2]], 6));
	for (let i = 0; i < 2; i++) {
		try {
			names.forEach((s) => {
				if (s === 'y') throw new Error(`no ${s}${i}`);
				console.log(s);
			});
		} catch (e) {
			console.log((e as Error).message);
		}
	}
}
