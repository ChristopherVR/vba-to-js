// The programs the playground offers: the modules in docs/examples/vba, which the documentation
// tests run with both executors against their recorded output.
const modules = import.meta.glob<string>('../../../examples/vba/*.bas', {
	query: '?raw',
	import: 'default',
	eager: true,
});

export interface Sample {
	readonly name: string;
	readonly title: string;
	readonly source: string;
}

/** Short titles for the picker; a module without one is listed by its file name. */
const TITLES: Readonly<Record<string, string>> = {
	primes: 'Prime sieve (tight loops)',
	hero: 'Fibonacci (home page)',
	text: 'Strings and Select Case',
	errors: 'Error handling',
	records: 'Types, Collection and recursion',
};

export const SAMPLES: readonly Sample[] = Object.entries(modules)
	.map(([path, raw]) => {
		const name = path.replace(/^.*\//, '').replace(/\.bas$/, '');
		const source = raw.replace(/\r\n/g, '\n');
		return { name, title: TITLES[name] ?? name, source };
	})
	// The sieve first: it shows the difference in speed.
	.sort(
		(a, b) =>
			Number(b.name === 'primes') - Number(a.name === 'primes') || a.title.localeCompare(b.title),
	);
