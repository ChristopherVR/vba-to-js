/**
 * VBA to readable TypeScript. The translator keeps the program's names, comments and shape:
 * a module becomes a TypeScript module, a class module a class, declared VBA types become
 * TypeScript types, and VBA semantics JavaScript lacks (Variant arithmetic, `Option Compare
 * Text`, array bounds, `Err`) come from `vba-to-js/helpers`. Every construct either translates
 * or is reported with its VBA span; nothing is dropped silently.
 *
 * @module translate
 */
export type { Diagnostic, DiagnosticCode, DiagnosticSeverity } from '../front/diagnostics';
export type { VbaModuleInput } from '../front/project';
export type { SourceMapV3 } from '../ts/sourcemap';
export type { SupportFile } from '../standalone/helpers';
export { OFFICE_HOST_GLOBALS, type TranslateOptions } from './options';
export {
	translateModule,
	translateModules,
	type TranslateResult,
	type TranslatedModule,
} from './program';
