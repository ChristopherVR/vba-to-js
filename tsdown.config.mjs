import { defineConfig } from 'tsdown';

// One entry per public subpath. Dependencies (vba-interpreter, acorn, @babel/parser) stay external.
export default defineConfig({
	entry: {
		index: 'src/index.ts',
		compile: 'src/compile/index.ts',
		translate: 'src/translate/index.ts',
		reverse: 'src/reverse/index.ts',
		host: 'src/host/index.ts',
		helpers: 'src/helpers/index.ts',
		browser: 'src/browser/index.ts',
		node: 'src/node/index.ts',
		// The `vba-to-js` command (package.json `bin`), not an import subpath.
		cli: 'src/cli/main.ts',
	},
	format: ['esm'],
	dts: true,
	platform: 'neutral',
	target: 'es2022',
	sourcemap: true,
	clean: false,
	external: [/^vba-interpreter(\/.*)?$/, /^acorn$/, /^@babel\/(parser|types)$/, /^node:/],
});
