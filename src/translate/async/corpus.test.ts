// The conformance corpus translated asynchronously; the programs are in programs-1 to programs-8.
import { describe, expect, it } from 'vitest';
import { translateModules } from '../index';
import { hostGlobals, thereAndBack, ticking } from '../test-support/async-programs';
import {
	corpusAvailable,
	corpusOptions,
	loadRunner,
	runTranslated,
	type CorpusExpected,
} from '../test-support/corpus';

describe.skipIf(!corpusAvailable)('corpus translated asynchronously', () => {
	it('matches Excel over a host that answers later', { timeout: 300_000 }, async () => {
		const runner = await loadRunner();
		const cases = runner.loadConformanceCases().filter((c) => c.expected !== undefined);
		const failing: string[] = [];
		for (const c of cases) {
			const modules = c.modules.map(ticking);
			const written = translateModules(modules, { ...corpusOptions, hostGlobals, async: true });
			const actual = await runTranslated(c, written.modules, runner.CAPTURE_LOCALE, true);
			if (!runner.sameOutcome(c.expected as CorpusExpected, actual)) failing.push(c.name);
		}
		expect(failing).toEqual([]);
	});

	it('translates back to the VBA synchronous code gives', { timeout: 300_000 }, async () => {
		const cases = (await loadRunner()).loadConformanceCases();
		const differing = cases.filter(
			(c) =>
				JSON.stringify(thereAndBack(c.modules, true)) !==
				JSON.stringify(thereAndBack(c.modules, false)),
		);
		expect(differing.map((c) => c.name)).toEqual([]);
	});
});
