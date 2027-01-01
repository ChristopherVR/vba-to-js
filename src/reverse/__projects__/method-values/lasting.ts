// A list that a method adds to, called by a function that was kept for later.
class Journal {
	constructor(private a: string[]) {}
	say(s: string): void {
		this.a.push(s);
	}
}

export function lasting(): void {
	const lines: string[] = [];
	const journal = new Journal(lines);
	const hooks: (() => void)[] = [];
	for (const name of ['x', 'y']) hooks.push(() => journal.say(name));
	hooks.forEach((h) => h());
	console.log(lines.length, lines.join());
}
