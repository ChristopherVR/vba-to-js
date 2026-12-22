/**
 * `import { compileProgram, compileToSource } from 'vba-to-js/compile'`
 *
 * The execution compiler: VBA modules to JavaScript that runs on the vba-interpreter runtime, in
 * a sandbox, behind the shared executor contract (`vba-interpreter/exec`). `compileProgram`
 * returns a `VbaProgram` a host can use in place of the interpreter's; `compileToSource` returns
 * the generated JavaScript.
 *
 * @module compile
 */
// vba-to-js/compile: compiles VBA modules to JavaScript that runs on the vba-interpreter runtime, as a
// `VbaProgram` of the shared executor contract (`vba-interpreter/exec`), so a host can swap it for
// the interpreter. See docs/architecture.md for the layers and the pipeline.
export {
	compileProgram,
	compileToSource,
	type CompileOptions,
	type CompiledSource,
} from './pipeline/compile';
export type { LineEntry } from './abi/line-table';
export { compileToModule, type CompiledModule, type ModuleCompileOptions } from './pipeline/module';
export type { HostedProgram, HostEvent, HostOptions, RunOptions } from './run/instantiate';

export type {
	DebugBreakpoint,
	DebugCommand,
	DebugFrame,
	DebugInspector,
	DebugLocal,
	DebugMember,
	DebugPause,
	DebugResult,
	DebugRunSettings,
	DebugValue,
	ProgramDebugger,
} from './pipeline/debug';
export { SandboxLoader } from './load/sandbox';
export { SandboxValidator } from './load/validator';
