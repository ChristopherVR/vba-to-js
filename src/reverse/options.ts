// What the reverse translator takes and gives back.
import type { Diagnostic } from '../front/diagnostics';

/** One TypeScript file to turn back into a VBA module. */
export interface TsModuleInput {
	/** The file name (`Module1.ts`); without an `Attribute VB_Name` pragma it names the module. */
	readonly fileName: string;
	/** The TypeScript source. */
	readonly source: string;
}

/** Options of {@link reverseModules}. */
export interface ReverseOptions {
	/** Convert translated plain Basic modules to VBA instead of preserving their dialect. */
	readonly vbaOnly?: boolean;
	/**
	 * The module specifier translated code imports the helpers from (default `vba-to-js/helpers`,
	 * as the translator writes it); imports from it name VBA's library, not user code.
	 */
	readonly helpersModule?: string;
	/** The indentation of one block level (default four spaces, as the VBA editor uses). */
	readonly indent?: string;
	/** The line break (default `\r\n`, as VBA exports modules). */
	readonly newline?: string;
}

/** The kind of VBA module a file becomes; `document` is the module of a sheet or a workbook. */
export type ReversedModuleKind = 'standard' | 'class' | 'form' | 'document';

/** One VBA module written from a TypeScript file. */
export interface ReversedModule {
	/** Plain LibreOffice Basic. Pass this flag along when binding the returned source. */
	readonly basic?: boolean;
	/** The VBA module name. */
	readonly name: string;
	/** The export file name: `Name.bas`, `Name.cls` or `Name.frm`. */
	readonly fileName: string;
	readonly kind: ReversedModuleKind;
	/** Exported VBA source, or plain Basic source with `Option VBASupport 0` when basic is true. */
	readonly code: string;
	/** What could not be written as VBA, with the TypeScript span it is about. */
	readonly diagnostics: readonly Diagnostic[];
}

/** The result of {@link reverseModules}. */
export interface ReverseResult {
	readonly modules: readonly ReversedModule[];
	/** Every module's diagnostics, in module order. */
	readonly diagnostics: readonly Diagnostic[];
}

/** The options with their defaults filled in. */
export interface ResolvedReverseOptions {
	readonly vbaOnly: boolean;
	readonly helpersModule: string;
	readonly indent: string;
	readonly newline: string;
}
