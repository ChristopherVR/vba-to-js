// Runs the benchmark macros through the compiler, with line tracking on (the default) and off, and
// reports for each the first run (cold: the JIT has not seen the generated code) and the best of the
// next 5 (warm), the compile time and the generated code size. Not shipped. `bun bench/run.ts`;
// under Node, bundle it first (see AGENTS.md). Set VBA_INTERP to the interpreter's
// `src/interp/index.ts` to time the interpreter on the same sources in the same process.
import type { VbaProgram, VbaProgramOptions } from 'vba-interpreter/exec';
import { compileProgram, compileToSource } from '../src/index';
import { CASES, LIFETIME_CASES, type BenchCase } from './cases';

const RUNS = 5;
type Factory = (options: VbaProgramOptions) => VbaProgram;
interface Timing {
	readonly first: number;
	readonly best: number;
	readonly value: string;
}

const crlf = (s: string): string => s.replace(/\n/g, '\r\n');
const modulesOf = (c: BenchCase): VbaProgramOptions['modules'] => [
	{ name: 'Module1', kind: 'standard', source: crlf(c.source) },
	...(c.classes ?? []).map((m) => ({
		name: m.name,
		kind: 'class' as const,
		source: crlf(m.source),
	})),
];

async function time(make: Factory, c: BenchCase): Promise<Timing> {
	const program = make({ modules: modulesOf(c), ...(c.globals ? { globals: c.globals } : {}) });
	let first = 0;
	let best = Infinity;
	let value = '';
	for (let i = 0; i <= RUNS; i++) {
		const started = performance.now();
		const r = await program.run('Main');
		const took = performance.now() - started;
		if (i === 0) first = took;
		else best = Math.min(best, took);
		if (!r.ok) throw new Error(`${c.name}: ${r.status} ${r.error?.description ?? ''}`);
		value = String(r.value?.v);
	}
	program.dispose();
	return { first, best, value };
}

const interpPath = process.env.VBA_INTERP;
const interp: Factory | null = interpPath
	? ((await import(interpPath)) as { createInterpreter: Factory }).createInterpreter
	: null;
const noLines: Factory = (o) => compileProgram({ ...o, lineInfo: false });

const ms = (n: number): string => `${n.toFixed(1).padStart(7)} ms`;
const pair = (t: Timing): string => `${ms(t.first)} ${ms(t.best)}`;
console.log(
	`${'case (cold, warm)'.padEnd(32)} ${'compiled'.padStart(21)} ${'no lines'.padStart(21)} ${interp ? 'interpreter'.padStart(21) : ''}  compile  JS bytes  value`,
);
for (const c of [...CASES, ...LIFETIME_CASES]) {
	const t0 = performance.now();
	const src = compileToSource({ modules: modulesOf(c) });
	const compileMs = performance.now() - t0;
	const compiled = await time(compileProgram, c);
	const bare = await time(noLines, c);
	const viaInterp = interp ? await time(interp, c) : null;
	console.log(
		`${c.name.padEnd(32)} ${pair(compiled)} ${pair(bare)} ${viaInterp ? ` ${pair(viaInterp)}` : ''}  ${compileMs.toFixed(1).padStart(5)} ms ${String(src.source.length).padStart(8)}  ${compiled.value}`,
	);
}
