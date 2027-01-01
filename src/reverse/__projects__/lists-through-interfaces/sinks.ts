interface Sink {
	write(s: string): void;
	flush(): void;
}
class Mem implements Sink {
	constructor(readonly out: string[]) {}
	write(s: string) {
		this.out.push(s);
	}
	flush() {
		this.out.push('.');
	}
}
class Tee implements Sink {
	constructor(
		private readonly a: Sink,
		private readonly b: Sink,
	) {}
	write(s: string) {
		this.a.write(s);
		this.b.write(s.toUpperCase());
	}
	flush() {
		this.a.flush();
		this.b.flush();
	}
}
export function sinks(): void {
	const x: string[] = [];
	const y: string[] = [];
	const t: Sink = new Tee(new Mem(x), new Mem(y));
	t.write('q');
	t.flush();
	console.log(x, y);
	const both = [x, y];
	t.write('r');
	console.log(both);
}
