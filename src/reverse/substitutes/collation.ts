// `a.localeCompare(b, locale, options)`: how the options compare, and whether the locale sorts as most
// do, which is all that the support module's `LocaleCompare` knows.
import type { Options } from './locale-patterns';

/** What `LocaleCompare` is given after the texts. */
export interface Collation {
	readonly level: 1 | 2 | 3 | 4;
	readonly numbers: boolean;
	readonly capitalsFirst: boolean;
	/** Whether the locale has an order of its own for some letters. */
	readonly isOwn: boolean;
}

const LEVELS = { base: 1, accent: 2, variant: 3, case: 4 } as const;
const KNOWN = /^(?:sensitivity|numeric|caseFirst|usage|localeMatcher)$/;
const LETTERS = [...'aábcčdđeéfghiíjklłmnňoóöøpqrřsštuúüvwxyýzžåäæþ', 'ch', 'ñ', 'll', 'ı'];

/** How two texts are compared, or null where VBA has no form for an option. */
export function collation(locale: string, options: Options): Collation | null {
	if (!Object.keys(options).every((k) => KNOWN.test(k))) return null;
	try {
		const made = new Intl.Collator(locale || 'en', options as Intl.CollatorOptions);
		const { sensitivity, numeric, caseFirst } = made.resolvedOptions();
		const sorted = (l: string): string => [...LETTERS].sort(new Intl.Collator(l).compare).join(' ');
		return {
			level: LEVELS[sensitivity as keyof typeof LEVELS],
			numbers: numeric,
			capitalsFirst: caseFirst === 'upper',
			isOwn: !!locale && sorted(locale) !== sorted('en'),
		};
	} catch {
		return null;
	}
}
