/**
 * TypeScript back to VBA. Reads the translator's output (`vba-to-js/translate`) and a documented
 * subset of hand-written TypeScript (functions, typed variables, loops, `if`/`switch`, classes
 * with accessors, `Ref<T>` parameters and the helpers), parsed with `@babel/parser`, and writes
 * VBA modules in the export format. Anything outside the subset is reported with its
 * TypeScript span; see docs/translation.md.
 *
 * @module reverse
 */
export type { Diagnostic, DiagnosticCode, DiagnosticSeverity } from '../front/diagnostics';
export type {
	ReversedModule,
	ReversedModuleKind,
	ReverseOptions,
	ReverseResult,
	TsModuleInput,
} from './options';
export { reverseModule, reverseModules } from './program';
