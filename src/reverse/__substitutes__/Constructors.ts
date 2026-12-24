// Constructor defaults, and private members with the names of locals.
class P {
	private log: string[] = [];
	constructor(
		private x = 3,
		public label = 'p',
		y?: number,
	) {
		this.log.push(String(x) + label + (y === undefined ? 'none' : y));
	}
	get(): string {
		const x = this.x + 1;
		const log = this.log;
		return x + log.join('|') + this.label;
	}
	each(f: (n: number) => number): number {
		return [1, 2].map((x) => f(x) + this.x).reduce((a, b) => a + b, 0);
	}
}
export function main(): void {
	console.log(new P().get(), new P(5).get(), new P(6, 'q', 7).get());
	console.log(new P(1).each((n) => n * 10));
}
