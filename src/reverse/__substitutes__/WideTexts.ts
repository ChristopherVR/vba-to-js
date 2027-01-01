// Text with characters that a module of the VBA editor cannot hold, in every place a text can be.
const ARROW = '→';
const BULLET = '• ';
const EURO = '€';
const PLAIN = 'café';
enum Mark {
	Yes = '✓',
	No = '✗',
}
const ICONS: Record<string, string> = { ok: '✓', 温度: '°C', łódź: 'x' };
const LIST = ['日本', 'Việt'] as const;
class Row {
	static readonly SEP = ' │ ';
	private tail = '…';
	constructor(
		readonly name: string,
		readonly unit = '™',
	) {}
	toString() {
		return `${this.name}${Row.SEP}${this.unit}${this.tail}`;
	}
}
function line(s: string, mark: string = '–'): string {
	return `${mark} ${s} ${ARROW} ${s.length}`;
}
const kind = (c: string) => {
	switch (c) {
		case '€':
			return 'euro';
		case '£':
			return 'pound';
		case ARROW:
			return 'arrow';
		default:
			return c > '一' ? 'wide' : 'other';
	}
};
export function main(): void {
	console.log(line('日本'), line(PLAIN, BULLET), EURO + 5, PLAIN.length, `“quoted” ${1 + 1}`);
	console.log(
		Mark.Yes,
		Mark.No,
		ICONS.ok,
		ICONS['温度'],
		ICONS['łódź'],
		LIST.join('→'),
		LIST[1].length,
	);
	console.log(String(new Row('π')), ['€', '£', '→', '丁', 'a'].map(kind).join());
	console.log(
		'a→b→c'.split('→'),
		'x–y'.replace('–', '-'),
		'x…y…z'.replace(/…/g, '...'),
		/[α-ω]+/.exec('abc αβγ')?.[0],
		'€'.charCodeAt(0),
		'→' === '\u2192',
		'😀'.length,
	);
	console.log({ ключ: 'значение', list: ['→'] });
	console.log(JSON.stringify({ a: '→' }));
	try {
		throw new Error('Ошибка: ' + EURO);
	} catch (e) {
		console.log((e as Error).message);
	}
}
