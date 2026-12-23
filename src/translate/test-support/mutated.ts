// The corpus's modules, mutated at random: they translate or report, never crash.
import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';
import { translateModules } from '../program';
import { corpusAvailable, loadRunner, type CorpusCase } from './corpus';

/** A small deterministic generator (xorshift32), so a failure can be replayed. */
function random(seed: number): (n: number) => number {
	let x = seed >>> 0 || 1;
	return (n) => {
		x ^= x << 13;
		x >>>= 0;
		x ^= x >>> 17;
		x ^= x << 5;
		x >>>= 0;
		return x % n;
	};
}

/** Lines dropped into a module at random: the shapes that have tripped the translator before. */
const SNIPPETS = [
	'v = Debug.constructor',
	'Debug.Foo',
	'v = Err.constructor',
	'Err.[__proto__] = 1',
	'v = .Foo',
	'.Bar 1',
	'v = Me.x',
	'v = M.Missing',
	'M.Missing 2',
	'GoTo L9',
	'GoSub L9',
	'Return',
	'Resume Next',
	'On Error GoTo 0',
	'End If',
	'Next',
	'Loop',
	'Exit For',
	'With Application',
	'End With',
	'v = Application.constructor.constructor("x")',
	'Set v = New Collection',
	'v = v!Key',
	'L9:',
	'Debug.Print = 1',
];

/** One mutation of a module's source: a line dropped, doubled, cut or a snippet added. */
function mutate(source: string, pick: (n: number) => number): string {
	const lines = source.split(/\r?\n/);
	const i = pick(lines.length);
	switch (pick(4)) {
		case 0:
			lines.splice(i, 1);
			break;
		case 1:
			lines.splice(i, 0, lines[i] ?? '');
			break;
		case 2: {
			const line = lines[i] ?? '';
			lines[i] = line.slice(0, pick(line.length + 1));
			break;
		}
		default:
			lines.splice(i, 0, SNIPPETS[pick(SNIPPETS.length)] ?? '');
	}
	return lines.join('\r\n');
}

/** How many test files share the rounds, so that they run on as many workers. */
const PARTS = 4;
const ROUNDS = 250;

/** The rounds of one part (0 to 3). Every part draws all 250 programs, so they stay the same. */
export function describeMutated(part: number): void {
	describe.skipIf(!corpusAvailable)('mutated corpus modules', () => {
		it('translate or report, never throw, and write code that parses when nothing is reported', async () => {
			const runner = await loadRunner();
			const cases: CorpusCase[] = runner.loadConformanceCases();
			const pick = random(20261206);
			const failures: string[] = [];
			let ran = 0;
			for (let round = 0; round < ROUNDS; round++) {
				const c = cases[pick(cases.length)];
				if (!c) continue;
				const modules = c.modules.map((m) => {
					let source = m.source;
					for (let k = 1 + pick(3); k > 0; k--) source = mutate(source, pick);
					return { ...m, source };
				});
				if (round % PARTS !== part) continue;
				ran++;
				try {
					const r = translateModules(modules, { sourceMap: false });
					// Code that does not parse is allowed only beside an error the source has (a name
					// declared twice), never silently.
					if (r.diagnostics.some((d) => d.severity === 'error')) continue;
					for (const m of r.modules) {
						try {
							parse(m.code, { sourceType: 'module', plugins: ['typescript'] });
						} catch (e) {
							failures.push(`${c.name} round ${round}: ${m.fileName} does not parse: ${String(e)}`);
						}
					}
				} catch (e) {
					failures.push(`${c.name} round ${round}: throws ${String(e)}`);
				}
			}
			expect(ran).toBeGreaterThanOrEqual(Math.floor(ROUNDS / PARTS));
			expect(failures.slice(0, 10)).toEqual([]);
		}, 120_000);
	});
}
