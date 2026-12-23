import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { publicEntries } from './scripts/docs-entries.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));

export default defineConfig({
	// The documentation examples import the package by name; they run against the source.
	resolve: {
		alias: publicEntries().map((e) => ({
			find: new RegExp(`^${e.specifier.replace(/[/-]/g, '\\$&')}$`),
			replacement: `${root}${e.source}`,
		})),
	},
	test: {
		// Every worker loads its modules through one Vite process, so more workers than half the cores
		// only wait for it. A test that times out still runs on beside the next: the limit is for hangs.
		maxWorkers: '50%',
		testTimeout: 30_000,
		include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'docs/examples/**/*.test.ts'],
	},
});
