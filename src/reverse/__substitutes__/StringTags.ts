// A class with a tag, and how its objects read as text.
class Tagged {
	constructor(readonly n: number) {}
	get [Symbol.toStringTag](): string {
		return 'Tag' + this.n;
	}
}
class Both {
	get [Symbol.toStringTag]() {
		return 'Both';
	}
	toString(): string {
		return 'own';
	}
}
class Plain {}
export function main(): void {
	console.log(
		`${new Tagged(1)}`,
		String(new Tagged(2)),
		new Tagged(3) + '!',
		`${new Both()}`,
		`${new Plain()}`,
		`${{}}`,
	);
	console.log(new Tagged(4).n);
}
