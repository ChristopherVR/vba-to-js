// A small library system.
type Genre = 'novel' | 'science' | 'art';
interface Book {
	readonly isbn: string;
	title: string;
	genre: Genre;
	copies: number;
	tags?: string[];
}
interface Loan {
	isbn: string;
	member: number;
	due: Date;
	returned?: boolean;
}
class LibraryError extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
		this.name = 'LibraryError';
	}
}
abstract class Member {
	private static next = 1;
	readonly id = Member.next++;
	constructor(public name: string) {}
	abstract get limit(): number;
	toString(): string {
		return `${this.name}#${this.id}(${this.limit})`;
	}
}
class Student extends Member {
	get limit(): number {
		return 2;
	}
}
class Teacher extends Member {
	constructor(
		name: string,
		private extra = 1,
	) {
		super(name);
	}
	get limit(): number {
		return 4 + this.extra;
	}
}
class Library {
	private books = new Map<string, Book>();
	private loans: Loan[] = [];
	add(...books: Book[]): this {
		for (const b of books) this.books.set(b.isbn, { ...b, tags: [...(b.tags ?? [])] });
		return this;
	}
	lend(isbn: string, m: Member, day: Date): Loan {
		const book = this.books.get(isbn);
		if (!book) throw new LibraryError('NO_BOOK', `No book ${isbn}`);
		const open = this.loans.filter((l) => !l.returned);
		if (open.filter((l) => l.member === m.id).length >= m.limit)
			throw new LibraryError('LIMIT', `${m} has enough`);
		if (open.filter((l) => l.isbn === isbn).length >= book.copies)
			throw new LibraryError('OUT', `${book.title} is out`);
		const loan: Loan = { isbn, member: m.id, due: new Date(day.getTime() + 14 * 86400000) };
		this.loans.push(loan);
		return loan;
	}
	giveBack(isbn: string, m: Member): boolean {
		const loan = this.loans.find((l) => l.isbn === isbn && l.member === m.id && !l.returned);
		if (loan) loan.returned = true;
		return loan !== undefined;
	}
	*overdue(at: Date): Generator<string> {
		for (const l of this.loans)
			if (!l.returned && l.due < at) yield `${this.books.get(l.isbn)!.title} -> ${l.member}`;
	}
	stats(): Record<Genre, number> {
		const out: Record<Genre, number> = { novel: 0, science: 0, art: 0 };
		for (const { genre, copies } of this.books.values()) out[genre] += copies;
		return out;
	}
	find(q: Partial<Pick<Book, 'genre' | 'title'>>): string[] {
		return [...this.books.values()]
			.filter(
				(b) =>
					(q.genre === undefined || b.genre === q.genre) &&
					(!q.title || b.title.toLowerCase().includes(q.title.toLowerCase())),
			)
			.map((b) => b.title)
			.sort();
	}
}
export function main(): void {
	const library = new Library().add(
		{ isbn: 'a', title: 'Dune', genre: 'novel', copies: 1 },
		{ isbn: 'b', title: 'Cosmos', genre: 'science', copies: 2, tags: ['space'] },
		{ isbn: 'c', title: 'The Dunes', genre: 'art', copies: 3 },
	);
	const ann = new Student('Ann');
	const bob = new Teacher('Bob');
	const eve = new Teacher('Eve', 3);
	console.log(`${ann} ${bob} ${eve}`);
	const day = new Date(Date.UTC(2024, 0, 20));
	console.log(library.lend('a', ann, day).due.toISOString());
	for (const [isbn, m] of [
		['a', bob],
		['zz', bob],
		['b', ann],
		['c', ann],
		['c', eve],
	] as [string, Member][]) {
		try {
			library.lend(isbn, m, day);
			console.log('ok', isbn, m.name);
		} catch (e) {
			if (e instanceof LibraryError) console.log(e.code, e.message, e.name);
			else throw e;
		}
	}
	console.log(library.giveBack('a', ann), library.giveBack('a', ann), [
		...library.overdue(new Date('2024-02-10T00:00:00Z')),
	]);
	console.log(
		library.stats(),
		library.find({ title: 'dune' }),
		library.find({ genre: 'science' }),
		library.find({}).length,
	);
}
