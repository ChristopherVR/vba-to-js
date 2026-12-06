import { defineConfig } from 'tsdown';

// One entry: the compiler's public API. Its dependencies (vba-interpreter, acorn) stay external.
export default defineConfig({
	entry: { index: 'src/index.ts' },
	format: ['esm'],
	dts: true,
	platform: 'neutral',
	target: 'es2022',
	sourcemap: true,
	clean: false,
	external: [/^vba-interpreter(\/.*)?$/, /^acorn$/],
});
