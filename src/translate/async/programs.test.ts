// The programs of `__parity__` and the conformance corpus translated asynchronously, over a host
// that answers later: they print what they print as synchronous code, and translate back to the
// same VBA. In the second form every procedure awaits the host first, so all of them are async.
import { describe, expect, it } from 'vitest';
import type { VbaModuleInput } from '../../front/project';
import { reverseModules } from '../../reverse/index';
import { OFFICE_HOST_GLOBALS, translateModules } from '../index';
import {
	corpusAvailable,
	corpusOptions,
	loadRunner,
	runTranslated,
	type CorpusExpected,
} from '../test-support/corpus';
import { filesFor, outcome, PROGRAMS } from '../test-support/programs';
import { translateAndRun } from '../test-support/run';

const HEADER =
	/^\s*(?:(?:Public|Private|Friend|Static)\s+)*(?:Sub|Function|Property\s+(?:Get|Let|Set))\s+\w/i;

/** The module with `Remote.Tick`, a member of the host, called first in every procedure. */
function ticking<T extends { readonly source: string }>(m: T): T {
	const lines = m.source.split(/\r?\n/);
	const out: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] as string;
		out.push(line);
		if (!HEADER.test(line) || /:.*End (Sub|Function|Property)/.test(line)) continue;
		while (/ _\s*$/.test(lines[i] as string)) out.push(lines[++i] as string);
		while (/^\s*Attribute /.test(lines[i + 1] ?? '')) out.push(lines[++i] as string);
		out.push('    Remote.Tick');
	}
	return { ...m, source: out.join('\n') };
}

const hostGlobals = [...OFFICE_HOST_GLOBALS, 'ConformanceOutput', 'Remote'];

/** The VBA a translation of `modules` translates back to, and what was said about it. */
function thereAndBack(modules: readonly VbaModuleInput[], async: boolean) {
	const { modules: written } = translateModules(modules, { ...corpusOptions, hostGlobals, async });
	const back = reverseModules(written.map((m) => ({ fileName: m.fileName, source: m.code })));
	return {
		code: back.modules.map((m) => m.code),
		diagnostics: back.diagnostics.map((d) => d.message),
	};
}

/**
 * Programs with a `Select Case` on an object. Asynchronous code reads its value once, before the
 * tests, so `Select Case` comes back; synchronous code tests the object and gives an `If` chain.
 */
const KEEPS_SELECT: ReadonlySet<string> = new Set(['defaults', 'default member 9']);

describe('programs translated asynchronously', () => {
	// Names a program does not declare are kept on the host object, so each run has its own.
	const host = () => ({ Remote: { Tick: () => new Promise<void>((done) => setTimeout(done)) } });
	it.each(PROGRAMS.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
		for (const modules of [p.modules, p.modules.map(ticking)]) {
			const options = { async: true, hostGlobals };
			const run = await translateAndRun(modules, 'M', 'Main', host(), filesFor(p), options);
			expect(outcome(run.printed, run.error)).toBe(p.prints);
			const back = thereAndBack(modules, true);
			const expected = thereAndBack(modules, false);
			if (!KEEPS_SELECT.has(p.name)) {
				expect(back).toEqual(expected);
				continue;
			}
			expect(back.code.join('\n')).toMatch(/Select Case a\r?\n/);
			const again = modules.map((m, i) => ({ ...m, source: back.code[i] as string }));
			expect(thereAndBack(again, false)).toEqual(expected);
		}
	});
});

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
