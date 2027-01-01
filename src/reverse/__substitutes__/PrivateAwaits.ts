// Private members in async work.
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
class Base {
	protected async note(t: string): Promise<void> {
		await sleep(1);
		console.log('note', t);
	}
}
class Jobs extends Base {
	#active = 0;
	#most = 0;
	static #made = 0;
	readonly #names: string[] = [];
	constructor() {
		super();
		Jobs.#made++;
	}
	#up(): void {
		this.#most = Math.max(this.#most, ++this.#active);
	}
	async job(name: string): Promise<number> {
		this.#up();
		try {
			await sleep(5);
			this.#names.push(name);
			return this.#names.length;
		} finally {
			this.#active--;
		}
	}
	get most(): number {
		return this.#most;
	}
	get names(): string {
		return this.#names.join();
	}
	static get made(): number {
		return Jobs.#made;
	}
	async report(): Promise<void> {
		for (const n of this.#names) {
			switch (n) {
				case 'b':
					continue;
				default:
					await this.note(n);
			}
		}
	}
}
export async function main(): Promise<void> {
	const j = new Jobs();
	console.log(await Promise.all(['a', 'b', 'c'].map((n) => j.job(n))), j.most, j.names, Jobs.made);
	await Promise.all([j.report(), sleep(1)]);
}
