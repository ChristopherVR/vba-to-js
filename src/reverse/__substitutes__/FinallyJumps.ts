// break, continue and return through finally blocks.
const log: string[] = [];
function f(xs: number[]): string {
	let s = '';
	outer: for (const x of xs) {
		for (let k = 0; k < 3; k++) {
			try {
				if (x === 1) continue;
				if (x === 2 && k === 1) break;
				if (x === 3) continue outer;
				if (x === 5) break outer;
				if (x === 4) throw new Error('four');
				if (x === 7 && k === 2) return s + 'R';
				s += `${x}${k} `;
			} catch (e) {
				if (k === 0) continue;
				s += (e as Error).message + ' ';
				break;
			} finally {
				log.push(`${x}.${k}`);
				try {
					if (k === 2) continue;
					s += '.';
				} finally {
					log.push('i');
				}
			}
			s += '| ';
		}
		s += '/';
	}
	return s;
}
export function main(): void {
	console.log(f([1, 2, 3, 4, 6]));
	console.log(f([6, 5, 6]), '-', f([7, 6]));
	console.log(log.join());
	let n = 0;
	while (true) {
		try {
			n++;
			switch (n) {
				case 1:
					continue;
				case 2:
					break;
				case 5:
					throw 'stop';
			}
			if (n === 7) break;
		} catch {
			n = 6;
			continue;
		} finally {
			n += 0.5;
			n = Math.floor(n);
		}
	}
	console.log(n);
}
