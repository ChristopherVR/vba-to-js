// Build-time data for the home page: how many corpus cases the compiler is known to fail (the
// list its conformance suite keeps, which may only shrink).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface StatusData {
	readonly knownFailures: readonly string[];
}

const src = fileURLToPath(new URL('../../../src/', import.meta.url));

export default {
	load(): StatusData {
		const file = readdirSync(src, { recursive: true }).find((f) =>
			String(f).endsWith('conformance-known.json'),
		);
		if (!file) throw new Error('src/**/conformance-known.json is missing');
		return { knownFailures: JSON.parse(readFileSync(`${src}${String(file)}`, 'utf8')) };
	},
};
