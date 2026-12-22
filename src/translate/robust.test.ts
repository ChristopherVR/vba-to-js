// The translator never throws, whatever the source: a construct it cannot translate becomes a
// diagnostic with its span. Names that have no value (`Debug.Foo`) are reported like the compiler
// reports them, and the corpus's modules, mutated at random, translate or report, never crash.
import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { translateModules } from './program';
import { corpusAvailable, loadRunner, type CorpusCase } from './test-support/corpus';

const one = (body: string) =>
	translateModules(
		[
			{
				name: 'M',
				kind: 'standard',
				source: `Sub Main()\r\n    Dim v\r\n    ${body}\r\nEnd Sub\r\n`,
			},
		],
		{ sourceMap: false },
	);

describe('names that have no value', () => {
	it.each([
		['v = Debug.constructor', 'Method or data member not found: constructor'],
		['v = Debug.Foo', 'Method or data member not found: Foo'],
		['Debug.Foo', 'Debug.Foo is not a procedure that can be called'],
		['Debug.Foo = 1', 'Method or data member not found: Foo'],
		['v = Debug.Foo(1)', 'Method or data member not found: Foo'],
		['v = Debug', 'Debug is not a value'],
	])('%s is reported, not written as undefined.Foo', (line, message) => {
		const r = one(line);
		expect(r.diagnostics.map((d) => d.message).join('\n')).toContain(message);
		expect(r.diagnostics.every((d) => d.span !== undefined)).toBe(true);
		const code = r.modules[0]?.code ?? '';
		expect(code).toContain('notTranslated(');
		expect(code).not.toContain('undefined.');
		expect(() => parse(code, { sourceType: 'module', plugins: ['typescript'] })).not.toThrow();
	});

	it('reports a member Err does not have', () => {
		const r = one('v = Err.constructor');
		expect(r.diagnostics.map((d) => d.message)).toEqual([
			'Method or data member not found: constructor',
		]);
		expect(r.modules[0]?.code).toContain(`notTranslated('Err.constructor')`);
	});

	it('guards a late-bound constructor without refusing the module', () => {
		const r = one(
			'Dim o As Object: Set o = Err\r\n    v = o.constructor\r\n    o.Constructor 1\r\n    Debug.Print Err.Number',
		);
		expect(r.diagnostics).toEqual([]);
		const code = r.modules[0]?.code ?? '';
		expect(code).toContain(`vbMember(o, 'constructor')`);
		expect(code).toContain(`vbInvoke(o, 'Constructor', `);
		expect(code).toContain('Err.Number');
	});
});

describe('file statements', () => {
	it.each([
		'Seek #1, 3',
		'Line Input #1, v',
		'Width #1, 5',
		'Print #1, v; 2',
		'Get #1, 2, v',
		'Close #1',
	])('%s keeps its whole text, last operand included', (line) => {
		const code = one(line).modules[0]?.code ?? '';
		expect(code).toContain('VbaFiles.');
		const reversed = reverseModules([{ fileName: 'M.ts', source: code }]);
		expect(reversed.diagnostics).toEqual([]);
		expect(reversed.modules[0]?.code).toContain(line);
	});
});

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

describe.skipIf(!corpusAvailable)('mutated corpus modules', () => {
	it('translate or report, never throw, and write code that parses when nothing is reported', async () => {
		const runner = await loadRunner();
		const cases: CorpusCase[] = runner.loadConformanceCases();
		const pick = random(20261206);
		const failures: string[] = [];
		for (let round = 0; round < 250; round++) {
			const c = cases[pick(cases.length)];
			if (!c) continue;
			const modules = c.modules.map((m) => {
				let source = m.source;
				for (let k = 1 + pick(3); k > 0; k--) source = mutate(source, pick);
				return { ...m, source };
			});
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
		expect(failures.slice(0, 10)).toEqual([]);
	}, 120_000);
});
