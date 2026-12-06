// Runs the benchmark macros through the compiler (best of 5 runs, after compiling once), with line
// tracking on (the default) and off, and reports compile time and generated code size. Not
// shipped. `bun bench/run.ts`; set VBA_INTERP to the interpreter's `src/interp/index.ts` to time
// the interpreter on the same sources in the same process.
import type { VbaProgram, VbaProgramOptions } from 'vba-interpreter/exec';
import { compileProgram, compileToSource } from '../src/index';
import { CASES, type BenchCase } from './cases';

const RUNS = 5;
type Factory = (options: VbaProgramOptions) => VbaProgram;

async function time(make: Factory, c: BenchCase): Promise<{ best: number; value: string }> {
	const program = make({
		modules: [{ name: 'Module1', kind: 'standard', source: c.source.replace(/\n/g, '\r\n') }],
		...(c.globals ? { globals: c.globals } : {}),
	});
	let best = Infinity;
	let value = '';
	for (let i = 0; i < RUNS; i++) {
		const started = performance.now();
		const r = await program.run('Main');
		best = Math.min(best, performance.now() - started);
		if (!r.ok) throw new Error(`${c.name}: ${r.error?.description ?? r.aborted}`);
		value = String(r.value?.v);
	}
	program.dispose();
	return { best, value };
}

const interpPath = process.env.VBA_INTERP;
const interp: Factory | null = interpPath
	? ((await import(interpPath)) as { createInterpreter: Factory }).createInterpreter
	: null;
const noLines: Factory = (o) => compileProgram({ ...o, lineInfo: false });

const ms = (n: number): string => `${n.toFixed(1).padStart(7)} ms`;
console.log(
	`${'case'.padEnd(38)} ${'compiled'.padStart(10)} ${'no lines'.padStart(10)} ${interp ? 'interpreter'.padStart(12) : ''}  compile  JS bytes  value`,
);
for (const c of CASES) {
	const t0 = performance.now();
	const src = compileToSource({
		modules: [{ name: 'Module1', kind: 'standard', source: c.source }],
	});
	const compileMs = performance.now() - t0;
	const compiled = await time(compileProgram, c);
	const bare = await time(noLines, c);
	const viaInterp = interp ? await time(interp, c) : null;
	console.log(
		`${c.name.padEnd(38)} ${ms(compiled.best)} ${ms(bare.best)} ${viaInterp ? ` ${ms(viaInterp.best)}` : ''}  ${compileMs.toFixed(1).padStart(5)} ms ${String(src.source.length).padStart(8)}  ${compiled.value}`,
	);
}
