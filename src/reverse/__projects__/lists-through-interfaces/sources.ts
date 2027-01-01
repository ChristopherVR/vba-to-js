interface S {
	go(): void;
	all(): string[];
}
class A implements S {
	constructor(private readonly log: string[]) {}
	go() {
		this.log.push('a');
	}
	all() {
		return this.log;
	}
}
class B implements S {
	private own: string[] = [];
	go() {
		this.own.push('b');
	}
	all() {
		return this.own;
	}
}
export function sources(): void {
	const log: string[] = [];
	const list: S[] = [new A(log), new B()];
	for (const s of list) s.go();
	console.log(
		log,
		list.map((s) => s.all()),
	);
	const one: S = list[0]!;
	one.go();
	console.log(log, one.all());
}
