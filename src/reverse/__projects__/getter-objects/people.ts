// Objects with getters in lists, Maps and spreads.
interface User {
	first: string;
	last: string;
	readonly full: string;
}
function user(first: string, last: string): User {
	return {
		first,
		last,
		get full() {
			return `${this.first} ${this.last}`;
		},
	};
}
export function people(): void {
	const us: User[] = [user('a', 'b')];
	us.push({ first: 'x', last: 'y', full: 'z' });
	const u = us[0]!;
	u.first = 'c';
	for (const x of us) console.log(x.full);
	console.log(u, us.find((x) => x.full === 'z')?.first);
	const m = new Map<string, User>([['k', u]]);
	console.log(m.get('k')?.full, Object.values(u).join(), Object.entries(u).length);
	const copy = { ...u };
	u.first = 'd';
	console.log(copy.full, u.full);
	let none: User | null = null;
	console.log(none);
	none = u;
	console.log(none.full);
}
