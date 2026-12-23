// The programs of `__parity__/translated.txt`, which translated code runs as VBA does and the
// compiler does not in every case: they print what they should as plain and exact code, and so does
// the translation of the VBA they translate back to (`async/programs-1.test.ts` and its siblings have the rest).
import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import type { TranslateOptions } from './index';
import { filesFor, outcome, TRANSLATED_PROGRAMS } from './test-support/programs';
import { translateAndRun } from './test-support/run';

describe('translated programs', () => {
	const forms: Record<string, TranslateOptions> = {
		plain: {},
		exact: { exactNumbers: 'bigint' },
	};
	describe.each(Object.entries(forms))('%s', (_form, options) => {
		it.each(TRANSLATED_PROGRAMS.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
			const run = async (modules: typeof p.modules) => {
				const done = await translateAndRun(modules, 'M', 'Main', {}, filesFor(p), options);
				expect(outcome(done.printed, done.error)).toBe(p.prints);
				return done.result.modules;
			};
			const written = await run(p.modules);
			const back = reverseModules(written.map((m) => ({ fileName: m.fileName, source: m.code })));
			expect(back.diagnostics).toEqual([]);
			await run(back.modules.map(({ name, kind, code }) => ({ name, kind, source: code })));
		});
	});
});
