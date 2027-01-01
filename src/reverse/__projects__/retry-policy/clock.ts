export interface Clock {
	now(): number;
	sleep(ms: number): Promise<void>;
}
export class FakeClock implements Clock {
	private time = 0;
	private readonly waiting: { at: number; go: () => void }[] = [];
	now() {
		return this.time;
	}
	sleep(ms: number) {
		return new Promise<void>((go) => {
			this.waiting.push({ at: this.time + ms, go });
		});
	}
	async run(until = Infinity) {
		for (;;) {
			await Promise.resolve();
			await Promise.resolve();
			this.waiting.sort((a, b) => a.at - b.at);
			const next = this.waiting[0];
			if (!next || next.at > until) return;
			this.waiting.shift();
			this.time = next.at;
			next.go();
		}
	}
}
