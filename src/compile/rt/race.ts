// Waits raced against a Promise that outlives them: the end of a run, a debugger's cancel. Each
// `Promise.race` would leave its reactions on that one until the run is over, so a loop that waits
// many times would run out of memory.
export class LastingRace {
	private readonly waits = new Set<(error: unknown) => void>();
	private over: { readonly error: unknown } | undefined;

	/** `end` only ever rejects. */
	constructor(end: Promise<never>) {
		end.catch((error: unknown) => {
			this.over = { error };
			for (const reject of this.waits) reject(error);
			this.waits.clear();
		});
	}

	/** How many waits are open. */
	get pending(): number {
		return this.waits.size;
	}

	/** Settles as `p` does, or rejects as `end` does when that comes first. */
	against<T>(p: Promise<T>): Promise<T> {
		return new Promise((resolve, reject) => {
			if (this.over) reject(this.over.error);
			else this.waits.add(reject);
			p.then(
				(value) => {
					this.waits.delete(reject);
					resolve(value);
				},
				(error: unknown) => {
					this.waits.delete(reject);
					reject(error);
				},
			);
		});
	}
}
