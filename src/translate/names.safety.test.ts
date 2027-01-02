// Regression tests for names: no two VBA names may become one TypeScript name, no name the
// translator makes up (`e`, `state`, `newT`, `let_Total`, `vba_vbDiv`, `host`) may take a VBA
// name's place, and module names the output's own files use are refused.
import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';
import { tsName, vbaNameOf } from '../bridge/identifiers';
import { reverseModules } from '../reverse/program';
import { translateModules } from './program';
import { translateAndRun } from './test-support/run';

/** Parses as TypeScript; Babel refuses a name declared twice in one scope. */
const parses = (code: string): void => {
	parse(code, { sourceType: 'module', plugins: ['typescript'] });
};

/** A deterministic stream of numbers in [0, 1). */
function random(seed: number): () => number {
	let s = seed >>> 0 || 1;
	return () => {
		s ^= s << 13;
		s ^= s >>> 17;
		s ^= s << 5;
		s >>>= 0;
		return s / 4294967296;
	};
}

describe('the name encoding', () => {
	it('is one to one, and decodes what it writes', () => {
		const next = random(7);
		const pieces = [
			'a',
			'Z',
			'_',
			'1',
			'$',
			' ',
			'$$',
			'class',
			'eval',
			'é',
			'-',
			'20',
			'$5d$',
			'ℵ',
		];
		const names = new Set<string>([
			'class',
			'class_',
			'class__',
			'NaN',
			'NaN_',
			'host',
			'x',
			'$$x',
		]);
		for (let tries = 0; names.size < 3000 && tries < 100_000; tries++) {
			let name = '';
			for (let n = 1 + Math.floor(next() * 5); n > 0; n--)
				name += pieces[Math.floor(next() * pieces.length)];
			names.add(name);
		}
		const seen = new Map<string, string>();
		for (const name of names) {
			const ts = tsName(name);
			expect(vbaNameOf(ts)).toEqual({ name, canonical: true });
			expect(seen.get(ts), `${name} and ${seen.get(ts)} share ${ts}`).toBeUndefined();
			seen.set(ts, name);
		}
	});
});

describe('names that collide in translation', () => {
	it('keeps reserved words, their suffixed spellings and escapes apart', async () => {
		const source = [
			'Dim class As Long',
			'Sub Main()',
			'    Dim class_ As Long, [a b] As Long, [$$a$20$b] As Long, NaN As Long, NaN_ As Long',
			'    class = 1: class_ = 2: [a b] = 3: [$$a$20$b] = 4: NaN = 5: NaN_ = 6',
			'    Debug.Print class; class_; [a b]; [$$a$20$b]; NaN; NaN_',
			'End Sub',
		].join('\r\n');
		const run = await translateAndRun([{ name: 'M', kind: 'standard', source }], 'M', 'Main');
		const code = run.result.modules[0]?.code ?? '';
		parses(code);
		expect(run.error).toBeNull();
		expect(run.printed).toEqual([' 1  2  3  4  5  6 ']);
		// And back: the same six names.
		const back = reverseModules([{ fileName: 'M.ts', source: code }]);
		const vba = back.modules[0]?.code ?? '';
		for (const name of ['class', 'class_', '[a b]', '[$$a$20$b]', 'NaN', 'NaN_'])
			expect(vba).toContain(`${name} As Long`);
		expect(back.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	});

	it('gives the names it makes up a number when a VBA name has them', async () => {
		const a = [
			'Public Total As Long',
			'Type T',
			'    v As Long',
			'End Type',
			'Function newT() As Long',
			'    newT = 30',
			'End Function',
			'Sub let_Total(x)',
			'    Debug.Print "mine"',
			'End Sub',
			'Dim Count_n As Long',
			'Sub Count()',
			'    Static n As Long',
			'    n = n + 1: Count_n = 100',
			'    Debug.Print n; Count_n',
			'End Sub',
			'Function F() As Long',
			'    Dim e As Long, state As String, vba_vbDiv, host, handler',
			'    e = 5: state = "s": vba_vbDiv = 9: host = 1: handler = 2',
			'    On Error GoTo H',
			'    GoTo L',
			'L:',
			'    F = 1 / 0',
			'    Exit Function',
			'H:',
			'    Debug.Print e; state; vba_vbDiv; host; handler; Application.Name',
			'    F = e',
			'End Function',
		].join('\r\n');
		const b = [
			'Sub Main()',
			'    Dim t As T, v',
			'    A.Total = 5',
			'    t.v = newT()',
			'    Count',
			'    Count',
			'    v = 1',
			'    Debug.Print A.Total; t.v; F(); v / 2',
			'End Sub',
		].join('\r\n');
		const run = await translateAndRun(
			[
				{ name: 'A', kind: 'standard', source: `${a}\r\n` },
				{ name: 'B', kind: 'standard', source: `${b}\r\n` },
			],
			'B',
			'Main',
			{ Application: { Name: 'app' } },
		);
		for (const m of run.result.modules) parses(m.code);
		expect(run.error).toBeNull();
		expect(run.printed).toEqual([' 1  100 ', ' 2  100 ', ' 5 s 9  1  2 app', ' 5  30  5  0.5 ']);
		const code = run.result.modules[0]?.code ?? '';
		expect(code).toMatch(/import \{ host as vba_host \}/);
		expect(code).toContain('export function newT2(): T');
		expect(code).toContain('export function let_Total2(');
	});

	it('never writes a module over an output file of the translation', () => {
		const modules = [
			{
				name: 'host',
				kind: 'standard' as const,
				source: 'Sub A()\r\nRange("A1").Select\r\nEnd Sub\r\n',
			},
			{ name: 'HOST', kind: 'standard' as const, source: 'Sub B()\r\nEnd Sub\r\n' },
			{ name: 'Helpers', kind: 'standard' as const, source: 'Sub C()\r\nEnd Sub\r\n' },
		];
		// The host object moves to a file no module can have; the second `host` is refused.
		const r = translateModules(modules);
		expect(r.modules.map((m) => m.fileName)).toEqual(['host.ts', 'Helpers.ts']);
		expect(r.modules[0]?.code).toContain("from './vba-host.js'");
		expect(r.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(1);
		// A file the caller chose stays the host's: both are refused.
		const chosen = translateModules(modules, { hostImport: './host.js' });
		expect(chosen.modules.map((m) => m.fileName)).toEqual(['Helpers.ts']);
		expect(chosen.diagnostics.filter((d) => d.code === 'name')).toHaveLength(2);
		const other = translateModules(
			[{ name: 'Glue', kind: 'standard', source: 'Sub A()\r\nEnd Sub\r\n' }],
			{ hostImport: './glue.js' },
		);
		expect(other.modules).toEqual([]);
	});
});

describe('names on the way back', () => {
	it('reports spellings the translator does not write and two names that are one', () => {
		const ts = [
			'export function Main() {',
			'\tlet $$x: Long = 1;',
			'\tlet x: Long = 2;',
			'\tlet $$q$a$: Long = 3;',
			'\tlet Y: Long = 4;',
			'\tlet y: Long = 5;',
			'}',
		].join('\n');
		const r = reverseModules([{ fileName: 'M.ts', source: ts }]);
		const messages = r.diagnostics.map((d) => `${d.severity} ${d.message}`);
		expect(messages).toContainEqual(expect.stringMatching(/warning \$\$x is not a name/));
		expect(messages).toContainEqual(expect.stringMatching(/error \$\$x and x are both/));
		expect(messages).toContainEqual(expect.stringMatching(/error "q\\n" is a name with/));
		// (Variables of one function that differ only by case get names of their own.)
		expect(messages).not.toContainEqual(expect.stringMatching(/error Y and y are both/));
		const names = [...(r.modules[0]?.code ?? '').matchAll(/^\s*(\w+) = [45]$/gm)].map((m) => m[1]);
		expect(new Set(names.map((n) => n?.toLowerCase())).size).toBe(2);
	});
});
