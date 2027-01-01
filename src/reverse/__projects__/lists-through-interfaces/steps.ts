abstract class Base {
	constructor(protected readonly log: string[]) {}
	abstract go(): void;
	twice() {
		this.go();
		this.go();
	}
}
class A extends Base {
	go() {
		this.log.push('a');
	}
}
class C extends A {
	override go() {
		super.go();
		this.log.push('c');
	}
}
export function steps(): void {
	const log: string[] = [];
	const s: Base = new C(log);
	s.twice();
	console.log(log);
	s.go();
	log.push('z');
	s.go();
	console.log(log);
}
