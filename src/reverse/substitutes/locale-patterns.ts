// What a locale writes for a number or a date, read once from the `Intl` of the machine that
// translates: the marks, the names and what stands around the digits. The VBA gets these as
// constants, so its text does not depend on the machine that runs it. A form that cannot be told
// from samples gives null.

export interface NumberPattern {
	readonly least: number;
	readonly most: number;
	readonly decimal: string;
	readonly group: string;
	readonly before: string;
	readonly after: string;
	readonly beforeNegative: string;
	readonly afterNegative: string;
	/** Digits in each group after the first three; 0 for no groups. */
	readonly size: number;
	/** How many digits a number has before it gets groups. */
	readonly from: number;
	readonly whole: number;
	readonly percent: boolean;
}

export type Options = Readonly<Record<string, string | number | boolean>>;

const DIGIT_PARTS = new Set(['integer', 'group', 'decimal', 'fraction']);

const text = (parts: readonly { readonly value: string }[]): string =>
	parts.map((p) => p.value).join('');

/** What stands before and after the digits. */
function around(parts: readonly Intl.NumberFormatPart[]): [string, string] {
	const digits = parts.map((p) => DIGIT_PARTS.has(p.type));
	const [first, last] = [digits.indexOf(true), digits.lastIndexOf(true)];
	return [text(parts.slice(0, first)), text(parts.slice(last + 1))];
}

const NUMBER_OPTIONS = new Set([
	...[
		'style',
		'currency',
		'currencyDisplay',
		'currencySign',
		'useGrouping',
		'minimumIntegerDigits',
	],
	...['minimumFractionDigits', 'maximumFractionDigits'],
]);

export function numberPattern(locale: string, options: Options): NumberPattern | null {
	if (!Object.keys(options).every((k) => NUMBER_OPTIONS.has(k))) return null;
	// The name of a currency and a unit change with the number.
	if (options.style === 'unit' || options.currencyDisplay === 'name') return null;
	try {
		if (!Intl.NumberFormat.supportedLocalesOf(locale).length) return null;
		const f = new Intl.NumberFormat(locale, options as Intl.NumberFormatOptions);
		const r = f.resolvedOptions();
		if (r.numberingSystem !== 'latn') return null;
		const scale = r.style === 'percent' ? 100 : 1;
		const parts = f.formatToParts(12345678901.5 / scale);
		const groups = parts.filter((p) => p.type === 'integer').map((p) => p.value.length);
		const mark = parts.find((p) => p.type === 'group')?.value ?? '';
		const grouped = (n: number): boolean =>
			f.formatToParts(n / scale).some((p) => p.type === 'group');
		const [before, after] = around(f.formatToParts(1 / scale));
		const [beforeNegative, afterNegative] = around(f.formatToParts(-1 / scale));
		const fraction = new Intl.NumberFormat(locale, { minimumFractionDigits: 1 });
		const decimal =
			parts.find((p) => p.type === 'decimal') ??
			fraction.formatToParts(1.5).find((p) => p.type === 'decimal');
		return {
			least: r.minimumFractionDigits ?? 0,
			most: r.maximumFractionDigits ?? 0,
			decimal: decimal?.value ?? '.',
			group: mark,
			before,
			after,
			beforeNegative,
			afterNegative,
			size: mark ? (groups.at(-2) ?? 3) : 0,
			from: grouped(1234) ? 4 : 5,
			whole: r.minimumIntegerDigits,
			percent: scale === 100,
		};
	} catch {
		return null;
	}
}

export interface DatePattern {
	/** The names of the months, of the days from Sunday, and AM and PM. */
	readonly names: readonly string[];
	/** What each part of a date is written as, in turn with the text after it. */
	readonly parts: readonly string[];
}

const DATE_FIELDS = ['weekday', 'year', 'month', 'day'];
const TIME_FIELDS = ['hour', 'minute', 'second'];
const DATE_OPTIONS = new Set([
	...[...DATE_FIELDS, ...TIME_FIELDS],
	...['dateStyle', 'timeStyle', 'hour12', 'hourCycle'],
]);

export type DateKind = 'format' | 'toLocaleString' | 'toLocaleDateString' | 'toLocaleTimeString';

/** The options a method uses when those given say nothing about its part of a date. */
function completed(kind: DateKind, options: Options): Options | null {
	const has = (keys: readonly string[]): boolean => keys.some((k) => k in options);
	const styled = 'dateStyle' in options || 'timeStyle' in options;
	if (styled) {
		if (kind === 'toLocaleDateString' && 'timeStyle' in options) return null;
		if (kind === 'toLocaleTimeString' && 'dateStyle' in options) return null;
		return options;
	}
	const numeric = (keys: readonly string[]): Options =>
		Object.fromEntries(keys.map((k) => [k, 'numeric']));
	const date = numeric(DATE_FIELDS.slice(1));
	const time = numeric(TIME_FIELDS);
	switch (kind) {
		case 'toLocaleDateString':
			return has(DATE_FIELDS) ? options : { ...options, ...date };
		case 'toLocaleTimeString':
			return has(TIME_FIELDS) ? options : { ...options, ...time };
		case 'toLocaleString':
			return has([...DATE_FIELDS, ...TIME_FIELDS]) ? options : { ...options, ...date, ...time };
		default:
			return has([...DATE_FIELDS, ...TIME_FIELDS]) ? options : { ...options, ...date };
	}
}

/** A date whose every field has one digit, and others to check the pattern with. */
const SAMPLE = Date.UTC(2003, 1, 5, 4, 6, 7);
const CHECKS = [
	...[SAMPLE, Date.UTC(2024, 11, 31, 23, 59, 58), Date.UTC(1999, 0, 1, 0, 0, 0)],
	...[Date.UTC(2010, 9, 10, 12, 30, 0), Date.UTC(2021, 7, 22, 13, 5, 9)],
	...Array.from({ length: 31 }, (_, i) => Date.UTC(2022, i % 12, i + 1, i % 24, i, i)),
];

export function datePattern(locale: string, given: Options, kind: DateKind): DatePattern | null {
	if (!Object.keys(given).every((k) => DATE_OPTIONS.has(k))) return null;
	const options = completed(kind, given);
	if (!options) return null;
	try {
		if (!Intl.DateTimeFormat.supportedLocalesOf(locale).length) return null;
		const f = new Intl.DateTimeFormat(locale, {
			...(options as Intl.DateTimeFormatOptions),
			timeZone: 'UTC',
		});
		const r = f.resolvedOptions();
		if (r.numberingSystem !== 'latn' || r.calendar !== 'gregory') return null;
		if (r.hourCycle && !/^h(?:12|23)$/.test(r.hourCycle)) return null;
		const value = (time: number, type: string): string =>
			f.formatToParts(time).find((p) => p.type === type)?.value ?? '';
		const names = [
			...Array.from({ length: 12 }, (_, i) => value(Date.UTC(2003, i, 5), 'month')),
			...Array.from({ length: 7 }, (_, i) => value(Date.UTC(2003, 1, 2 + i), 'weekday')),
			...[
				value(Date.UTC(2003, 1, 5, 4), 'dayPeriod'),
				value(Date.UTC(2003, 1, 5, 16), 'dayPeriod'),
			],
		];
		const parts: string[] = [];
		// The text of a date can have a plain space where its parts have a narrow one.
		const plain = !f.format(SAMPLE).includes('\u202f');
		for (const p of f.formatToParts(SAMPLE)) {
			if (p.type === 'literal') {
				const between = plain ? p.value.replaceAll('\u202f', ' ') : p.value;
				if (parts.length % 2) parts.push(between);
				else parts.push('', between);
				continue;
			}
			const token = tokenOf(p, r.hourCycle === 'h12');
			if (token === null) return null;
			if (parts.length % 2) parts.push('');
			parts.push(token);
		}
		const pattern = { names, parts };
		const right = CHECKS.every((time) => written(pattern, new Date(time)) === f.format(time));
		return right && !names.some((n) => n.includes('|')) ? pattern : null;
	} catch {
		return null;
	}
}

function tokenOf(p: Intl.DateTimeFormatPart, half: boolean): string | null {
	const wide = p.value.length === 2 && p.value.startsWith('0');
	const plain = /^\d+$/.test(p.value);
	switch (p.type) {
		case 'weekday':
			return 'E';
		case 'dayPeriod':
			return 'a';
		case 'month':
			return plain ? (wide ? 'MM' : 'M') : 'N';
		case 'year':
			return p.value === '2003' ? 'y' : wide ? 'yy' : null;
		case 'day':
			return plain ? (wide ? 'dd' : 'd') : null;
		case 'hour':
			return `${half ? 'h' : 'H'}`.repeat(wide ? 2 : 1);
		case 'minute':
			return wide ? 'mm' : 'm';
		case 'second':
			return wide ? 'ss' : 's';
		default:
			return null;
	}
}

/** A date written as the support module's DateText writes it. */
function written({ names, parts }: DatePattern, d: Date): string {
	const two = (n: number): string => String(n).padStart(2, '0');
	const hour = d.getUTCHours();
	const values: Readonly<Record<string, string | undefined>> = {
		y: String(d.getUTCFullYear()),
		yy: two(d.getUTCFullYear() % 100),
		M: String(d.getUTCMonth() + 1),
		MM: two(d.getUTCMonth() + 1),
		N: names[d.getUTCMonth()],
		d: String(d.getUTCDate()),
		dd: two(d.getUTCDate()),
		E: names[12 + d.getUTCDay()],
		H: String(hour),
		HH: two(hour),
		h: String(hour % 12 || 12),
		hh: two(hour % 12 || 12),
		m: String(d.getUTCMinutes()),
		mm: two(d.getUTCMinutes()),
		s: String(d.getUTCSeconds()),
		ss: two(d.getUTCSeconds()),
		a: names[hour < 12 ? 19 : 20],
	};
	return parts.map((p, i) => (i % 2 ? p : (values[p] ?? ''))).join('');
}
