// The public entry points of the package, read from package.json `exports`: one per subpath,
// with the source file it is built from (`./dist/x.js` comes from `src/x.ts` or `src/x/index.ts`).
// The documentation site builds its API reference and its import aliases from this list, so a
// new subpath gets its API section with no change to the site.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

/**
 * @returns {{ specifier: string, module: string, source: string }[]} In `exports` order:
 *   `specifier` is what a user imports (`vba-to-js/compile`), `module` the TypeDoc module name
 *   (`vba-to-js` for the root, else the subpath), `source` the entry file relative to the root.
 */
export function publicEntries() {
	const manifest = JSON.parse(readFileSync(`${root}package.json`, 'utf8'));
	const entries = [];
	for (const [key, target] of Object.entries(manifest.exports ?? {})) {
		const built = typeof target === 'string' ? target : (target.import ?? target.default);
		if (typeof built !== 'string' || !built.endsWith('.js')) continue;
		const stem = built.replace(/^\.\/dist\//, '').replace(/\.js$/, '');
		const candidates = [`src/${stem}.ts`, `src/${stem}/index.ts`];
		const source = candidates.find((c) => existsSync(`${root}${c}`));
		if (!source) throw new Error(`exports["${key}"]: none of ${candidates.join(', ')} exists`);
		const sub = key.replace(/^\.\/?/, '');
		entries.push({
			specifier: sub ? `${manifest.name}/${sub}` : manifest.name,
			module: sub || manifest.name,
			source,
		});
	}
	return entries;
}
