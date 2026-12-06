// The round trip: every module of the vba-interpreter conformance corpus translated to TypeScript
// (`vba-to-js/translate`) and back (`vba-to-js/reverse`). A module comes back
// - `exact`: the same tokens and comments (keyword case, spacing and blank lines aside);
// - `equivalent`: the same program after normalising what VBA treats alike (`Dim a, b` and two
//   `Dim`s, `x.Item(k)` and `x(k)`, a single-line and a block `If`, ...; see vba-compare.ts);
// - `different`: neither. `roundtrip-known.json` lists those modules and the cases whose
//   round-tripped VBA no longer behaves as Excel did, each with the reason; both lists may only
//   shrink. See docs/translation.md for the definitions and the figures.
import { createInterpreter } from 'vba-interpreter';
import { browserPlatform, MemoryFileSystem } from 'vba-interpreter/browser';
import type { CompileVba } from 'vba-interpreter/exec';
import { describe, expect, it } from 'vitest';
import { loadRunner, translateCase, corpusAvailable } from '../translate/test-support/corpus';
import { reverseModules } from './index';
import known from './roundtrip-known.json';
import { closeness } from './test-support/vba-compare';

/** Modules the corpus harness supplies, not part of the programs under test. */
const HARNESS = new Set(['harness', 'harnessoutput']);

/**
 * The installed interpreter. A file case gets a memory file system of the installed package: the
 * runner's own comes from the checkout's source, whose errors (53, 76, ...) the installed runtime
 * would not recognise as VBA errors.
 */
const interpreter: CompileVba = (options) =>
	createInterpreter(
		options.session?.platform
			? {
					...options,
					session: {
						...options.session,
						platform: browserPlatform({ files: new MemoryFileSystem() }),
					},
				}
			: options,
	);

describe.skipIf(!corpusAvailable)('corpus round trip', () => {
	it('gives back equivalent VBA that behaves as Excel', { timeout: 600_000 }, async () => {
		const runner = await loadRunner();
		const counts = { exact: 0, equivalent: 0, different: 0 };
		const different: string[] = [];
		const misbehaving: string[] = [];
		let withDiagnostics = 0;
		const cases = runner.loadConformanceCases();
		for (const c of cases) {
			const ts = translateCase(c);
			const back = reverseModules(ts.map((m) => ({ fileName: m.fileName, source: m.code })));
			const reported = [...ts.flatMap((m) => m.diagnostics), ...back.diagnostics];
			if (reported.some((d) => d.severity !== 'info')) withDiagnostics++;
			const modules = c.modules.map((m) => {
				const r = back.modules.find((b) => b.name.toLowerCase() === m.name.toLowerCase());
				if (HARNESS.has(m.name.toLowerCase())) return { ...m, source: r?.code ?? m.source };
				const kind = r ? closeness(m.source, r.code) : 'different';
				counts[kind]++;
				if (kind === 'different') different.push(`${c.name}/${m.name}`);
				return { ...m, source: r?.code ?? '' };
			});
			if (!c.expected) continue;
			const outcome = await runner
				.runConformanceCase(interpreter, { ...c, modules })
				.catch(() => null);
			if (!outcome || !runner.sameOutcome(c.expected, outcome)) misbehaving.push(c.name);
		}
		const modules = counts.exact + counts.equivalent + counts.different;
		const behaving = cases.filter((c) => c.expected).length - misbehaving.length;
		console.log(
			`round trip: ${modules} modules of ${cases.length} cases: ${counts.exact} exact, ` +
				`${counts.equivalent} equivalent, ${counts.different} different; ` +
				`${withDiagnostics} cases with diagnostics; ${behaving} cases behave as Excel`,
		);
		const check = (found: string[], listed: Record<string, string>) => ({
			unexpected: found.filter((n) => !(n in listed)),
			nowFine: Object.keys(listed).filter((n) => !found.includes(n)),
		});
		expect({
			different: check(different, known.different),
			behaviour: check(misbehaving, known.behaviour),
		}).toEqual({
			different: { unexpected: [], nowFine: [] },
			behaviour: { unexpected: [], nowFine: [] },
		});
	});
});
