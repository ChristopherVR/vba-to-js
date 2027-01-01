// btoa and atob, which VBA has no functions for.
const fails = (run: () => string): string => {
	try {
		return run();
	} catch {
		return 'refused';
	}
};

export function main(): void {
	for (const s of ['', 'a', 'ab', 'abc', 'Hi there!', 'a\nb\u00e9\u00ff\u0000z'])
		console.log(btoa(s), atob(btoa(s)) === s, atob(btoa(s)).length);
	console.log(atob(' YW Jj '), ['a', 'b'].map(btoa).join(' '), atob('YQ'));
	console.log(
		fails(() => btoa('\u20ac')),
		fails(() => atob('a')),
		fails(() => atob('a*aa')),
	);
}
