// Lists reached through the pairs of a Map, and through a copy of the Map, are the Map's own.
class Index {
	private readonly words = new Map<string, number[]>();
	add(text: string, line: number): this {
		for (const w of text.split(' ')) {
			const at = this.words.get(w);
			if (at) at.push(line);
			else this.words.set(w, [line]);
		}
		return this;
	}
	trim(most: number): void {
		for (const [, lines] of [...this.words]) while (lines.length > most) lines.pop();
	}
	get entries(): [string, number[]][] {
		return Array.from(this.words);
	}
	show(): string {
		return [...this.words].map(([w, lines]) => `${w}:${lines.join('/')}`).join(' ');
	}
}

export function main(): void {
	const index = new Index().add('a b a', 1).add('b c', 2).add('a', 3);
	console.log(index.show());
	index.trim(2);
	console.log(index.show());
	index.entries[0]![1].push(99);
	console.log(index.show());

	const teams = new Map<string, string[]>([
		['red', ['Ann']],
		['blue', []],
	]);
	[...teams].forEach(([name, who]) => who.push(name));
	const empty = [...teams].filter(([, who]) => who.length < 2).map(([, who]) => who);
	empty[0]!.push('Bob');
	for (const pair of teams) pair[1].push('!');
	console.log(teams);
	const copy = new Map(teams);
	copy.get('red')!.length = 1;
	copy.set('green', ['Cid']);
	[...copy].at(-1)![1].push('Dee');
	console.log(teams, copy);
}
