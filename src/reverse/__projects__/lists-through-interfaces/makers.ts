interface S {
	go(): void;
}
class A implements S {
	constructor(private readonly log: string[]) {}
	go() {
		this.log.push('a');
	}
}
const make = (log: string[]): S => new A(log);
export function makers(): void {
	const log: string[] = [];
	const s = make(log);
	s.go();
	console.log(log);
	const m = new Map<string, S>([['k', make(log)]]);
	m.get('k')?.go();
	m.forEach((x) => x.go());
	console.log(log);
}
