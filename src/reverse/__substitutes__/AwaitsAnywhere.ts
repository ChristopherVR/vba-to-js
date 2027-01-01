// Async functions that go on beside each other, with awaits in every kind of statement.
const sleep = (ms: number) => new Promise<number>((r) => setTimeout(() => r(ms), ms));
class Stop extends Error {
	constructor(readonly code: number) {
		super('stop ' + code);
		this.name = 'Stop';
	}
}
const log: string[] = [];
async function kinds(name: string, kind: 'a' | 'b' | 'c'): Promise<string> {
	let out = name;
	outer: for (let i = 0; i < 3; i++) {
		switch (kind) {
			case 'a':
				out += await sleep(1);
				break;
			case 'b':
				await sleep(2);
				if (i === 1) break outer;
				out += 'b';
				continue;
			default:
				for (const x of [1, 2, 3]) {
					await sleep(1);
					if (x === 2) continue outer;
					out += x;
				}
		}
		out += ';';
	}
	return out;
}
async function guarded(n: number): Promise<number> {
	let total = 0;
	try {
		for (const x of [1, 2, 3]) {
			total += await sleep(x * 20);
			if (x === n) throw new Stop(x);
		}
		return total;
	} catch (e) {
		if (e instanceof Stop) {
			log.push(`${e.name} ${e.code}`);
			return -e.code;
		}
		throw e;
	} finally {
		log.push('finally ' + n);
		await sleep(2);
		log.push('after ' + n);
	}
}
class Pool {
	private active = 0;
	most = 0;
	private readonly done: number[] = [];
	constructor(private readonly limit: number) {}
	private async one(x: number): Promise<void> {
		this.active++;
		this.most = Math.max(this.most, this.active);
		try {
			if (x === 4) throw new Stop(4);
			this.done.push(await sleep(x));
		} finally {
			this.active--;
		}
	}
	async all(xs: readonly number[]): Promise<number[]> {
		const queue = [...xs];
		const worker = async (): Promise<void> => {
			while (queue.length) {
				const x = queue.shift()!;
				try {
					await this.one(x);
				} catch (e) {
					log.push('failed ' + (e as Error).message + (e instanceof Stop));
				}
			}
		};
		await Promise.all(Array.from({ length: this.limit }, () => worker()));
		return this.done;
	}
}
export async function main(): Promise<void> {
	console.log(await Promise.all([kinds('x', 'a'), kinds('y', 'b'), kinds('z', 'c')]));
	console.log(await Promise.all([guarded(2), guarded(9), guarded(1)]));
	console.log(log.splice(0).join(', '));
	const p = new Pool(2);
	console.log(await p.all([3, 1, 4, 2]), p.most);
	console.log(log.join(', '));
	const r = await Promise.allSettled([
		(async () => {
			try {
				await sleep(1);
			} finally {
				throw new Stop(7);
			}
		})(),
		(async () => {
			try {
				await Promise.reject(new Stop(8));
			} finally {
				log.push('x');
			}
		})(),
	]);
	console.log(
		r.map((s) => (s.status === 'rejected' ? `${s.reason.code} ${s.reason instanceof Stop}` : 'ok')),
	);
}
