// Accents apart from their letters and in one character with them.
const slug = (s: string) =>
	s
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.trim()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
const codes = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16)).join(' ');
export function main(): void {
	console.log(
		slug('  Crème Brûlée & Café!  '),
		slug('Ångström Ñandú Žižek'),
		slug('Việt Nam'),
		slug(''),
		slug('plain text'),
	);
	console.log(
		codes('é'.normalize('NFD')),
		codes('e\u0301'.normalize()),
		codes('ệ'.normalize('NFD')),
		codes('e\u0302\u0323'.normalize('NFC')),
		codes('e\u0302\u0323'.normalize('NFD')),
	);
	console.log(
		codes('q\u0323\u0307'.normalize()),
		codes('\u0301a'.normalize()),
		codes('a\u0301\u0301'.normalize()),
		codes('Ǻ'.normalize('NFD')),
		codes('й ΐ'.normalize('NFD')),
		codes('a\u0328\u0301'.normalize()),
	);
	console.log(
		('é' as string) === 'e\u0301',
		'é' === 'e\u0301'.normalize('NFC'),
		'ß ø ł'.normalize('NFD').length,
		['é', 'e'].map((x) => x.normalize('NFD').length),
	);
	for (const form of ['NFC', 'NFD']) console.log(form, 'über'.normalize(form).length);
}
