// The semantic check: every case of the vba-interpreter conformance corpus, translated to
// TypeScript, run on the helpers and compared with the output Excel gave. `semantic-known.json`
// lists the cases that still differ, each with the reason (see docs/translation.md); it may only
// shrink: a listed case that passes fails this suite until it is removed from the list. A second
// figure counts the cases that pass when numeric Variant subtypes are not compared (translated
// code holds plain JavaScript numbers, so `TypeName` of a whole number is Long).
import { describe, expect, it } from 'vitest';
import known from './semantic-known.json';
import {
	corpusAvailable,
	loadRunner,
	runTranslated,
	translateCase,
	type CorpusExpected,
} from './test-support/corpus';

const NUMERIC = /\b(Byte|Integer|Long|LongLong|Single|Double|Currency|Decimal)(?=[:(])/g;
const loosely = (o: CorpusExpected): string =>
	JSON.stringify({
		...o,
		output: o.output.map((l) => l.replace(NUMERIC, 'Number')),
		result: o.result?.replace(NUMERIC, 'Number') ?? null,
	});

describe.skipIf(!corpusAvailable)('translated corpus', () => {
	it('reports error 91 when a typed VBA class receiver is Nothing', async () => {
		const runner = await loadRunner();
		const testCase = runner.loadConformanceCases().find((entry) => entry.name === 'class_errors');
		if (!testCase?.expected) throw new Error('Missing VBA class error reference case');
		const actual = await runTranslated(testCase, translateCase(testCase), runner.CAPTURE_LOCALE);
		expect(actual.output[2]).toBe(testCase.expected.output[2]);
	});

	it('reports error 438 for a missing late-bound VBA method called as a statement', async () => {
		const runner = await loadRunner();
		const testCase = runner.loadConformanceCases().find((entry) => entry.name === 'class_errors');
		if (!testCase?.expected) throw new Error('Missing VBA class error reference case');
		const actual = await runTranslated(testCase, translateCase(testCase), runner.CAPTURE_LOCALE);
		expect(actual.output[3]).toBe(testCase.expected.output[3]);
	});

	it('reports error 451 for a late-bound write to a read-only property', async () => {
		const runner = await loadRunner();
		const testCase = runner.loadConformanceCases().find((entry) => entry.name === 'class_errors');
		if (!testCase?.expected) throw new Error('Missing VBA class error reference case');
		const actual = await runTranslated(testCase, translateCase(testCase), runner.CAPTURE_LOCALE);
		expect(actual.output[5]).toBe(testCase.expected.output[5]);
	});

	it('matches Excel outside the known gaps', { timeout: 300_000 }, async () => {
		const runner = await loadRunner();
		const cases = runner.loadConformanceCases().filter((c) => c.expected !== undefined);
		const failing: string[] = [];
		let loose = 0;
		for (const c of cases) {
			const expected = c.expected as CorpusExpected;
			let actual: CorpusExpected;
			try {
				actual = await runTranslated(c, translateCase(c), runner.CAPTURE_LOCALE);
			} catch (e) {
				actual = {
					output: [],
					result: null,
					error: { number: -2, description: String(e) },
					ended: false,
				};
			}
			if (!runner.sameOutcome(expected, actual)) failing.push(c.name);
			if (loosely(expected) === loosely(actual)) loose++;
		}
		const passed = cases.length - failing.length;
		console.log(
			`translated corpus: ${passed}/${cases.length} match Excel exactly, ${loose}/${cases.length} without numeric subtypes`,
		);
		const gaps = new Set(Object.keys(known));
		const newFailures = failing.filter((n) => !gaps.has(n));
		const nowPassing = [...gaps].filter(
			(n) => !failing.includes(n) && cases.some((c) => c.name === n),
		);
		expect({ newFailures, nowPassing }).toEqual({ newFailures: [], nowPassing: [] });
	});
});
