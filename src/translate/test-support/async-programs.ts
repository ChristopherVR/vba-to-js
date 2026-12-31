// The programs of `__parity__` and the conformance corpus translated asynchronously, over a host
// that answers later: they print what they print as synchronous code, and translate back to the
// same VBA. In the second form every procedure awaits the host first, so all of them are async.
import { describe, expect, it } from 'vitest';
import type { VbaModuleInput } from '../../front/project';
import { reverseModules } from '../../reverse/index';
import { OFFICE_HOST_GLOBALS, translateModules } from '../index';
import { corpusOptions } from './corpus';
import { filesFor, outcome, PROGRAMS, TRANSLATED_PROGRAMS } from './programs';
import { translateAndRun } from './run';

const HEADER =
	/^\s*(?:(?:Public|Private|Friend|Static)\s+)*(?:Sub|Function|Property\s+(?:Get|Let|Set))\s+\w/i;

/** The module with `Remote.Tick`, a member of the host, called first in every procedure. */
export function ticking<T extends { readonly source: string }>(m: T): T {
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

export const hostGlobals = [...OFFICE_HOST_GLOBALS, 'ConformanceOutput', 'Remote'];

/** The VBA a translation of `modules` translates back to, and what was said about it. */
export function thereAndBack(modules: readonly VbaModuleInput[], async: boolean) {
	const { modules: written } = translateModules(modules, { ...corpusOptions, hostGlobals, async });
	const back = reverseModules(written.map((m) => ({ fileName: m.fileName, source: m.code })));
	return {
		code: back.modules.map((m) => m.code),
		diagnostics: back.diagnostics.map((d) => d.message),
	};
}

/**
 * The same without blank lines: where a procedure that waits stands for a Public variable of an
 * interface, the blank lines around it are not those of the variable.
 */
function withoutBlankLines(result: ReturnType<typeof thereAndBack>) {
	const code = result.code.map((c) => c.split(/\r?\n/).filter((line) => line.trim() !== ''));
	return { ...result, code };
}

const hasPublicVariables = (modules: readonly VbaModuleInput[]): boolean =>
	modules.some((m) =>
		modules.some(
			(i) =>
				new RegExp(`^Implements ${i.name}\\s*$`, 'im').test(m.source) &&
				/^Public \w+[%&!#@$^]?(?: As |\s*$)/m.test(i.source),
		),
	);

/** How many test files share the programs, so that they run on as many workers. */
const PARTS = 8;

/** The tests of every eighth program, starting at `part` (0 to 7): one test file for each part. */
export function describeAsyncPrograms(part: number): void {
	const programs = [...PROGRAMS, ...TRANSLATED_PROGRAMS].filter((_, i) => i % PARTS === part);
	// Names a program does not declare are kept on the host object, so each run has its own.
	// A program that makes thousands of objects waits as many times: a timer takes 15 ms on Windows.
	const host = () => ({ Remote: { Tick: () => new Promise<void>((done) => setImmediate(done)) } });
	describe('programs translated asynchronously', { timeout: 30_000 }, () => {
		it.each(programs.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
			for (const modules of [p.modules, p.modules.map(ticking)]) {
				const options = { async: true, hostGlobals };
				const run = await translateAndRun(modules, 'M', 'Main', host(), filesFor(p), options);
				expect(outcome(run.printed, run.error)).toBe(p.prints);
				const [waiting, plain] = [thereAndBack(modules, true), thereAndBack(modules, false)];
				if (hasPublicVariables(modules))
					expect(withoutBlankLines(waiting)).toEqual(withoutBlankLines(plain));
				else expect(waiting).toEqual(plain);
			}
		});
	});
}
