import { defineConfig } from 'tsdown';

// One entry: the compiler's public API. vba-interpreter stays an external dependency.
export default defineConfig({
	entry: { index: 'src/index.ts' },
	format: ['esm'],
	dts: true,
	platform: 'neutral',
	target: 'es2022',
	sourcemap: true,
	clean: false,
	external: [/^vba-interpreter(\/.*)?$/],
});
