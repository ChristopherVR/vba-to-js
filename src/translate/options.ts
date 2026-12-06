// The translator's options and their defaults.

/** How the translator writes TypeScript. Every option has a default. */
export interface TranslateOptions {
	/** The module specifier of the helpers (default `vba-to-js/helpers`). */
	readonly helpersImport?: string;
	/**
	 * The module specifier of the host object, a module the user supplies that exports `host` (an
	 * object with `Application`, `Range`, `ActiveDocument`, ...). Default `./host`.
	 */
	readonly hostImport?: string;
	/**
	 * Names that are host objects (`Application`, `Range`). Default {@link OFFICE_HOST_GLOBALS}.
	 * A name the project does not declare is also read from the host.
	 */
	readonly hostGlobals?: readonly string[];
	/**
	 * `keep` (default) keeps VBA's names; `camelCase` lower-cases the first letter of procedures,
	 * variables and parameters. Only `keep` translates back to the same VBA.
	 */
	readonly naming?: 'keep' | 'camelCase';
	/**
	 * Store results of whole-number arithmetic through `CLng`/`CInt`, so an overflow raises error
	 * 6 as in VBA (default false: plain JavaScript arithmetic).
	 */
	readonly overflowChecks?: boolean;
	/** Produce a source map (default true). */
	readonly sourceMap?: boolean;
	/** `#Const` values for conditional compilation. */
	readonly constants?: Readonly<Record<string, number | string | boolean>>;
}

/** The global objects of Excel, Word and PowerPoint that macros use without qualification. */
export const OFFICE_HOST_GLOBALS: readonly string[] = [
	'Application',
	'ActiveCell',
	'ActiveChart',
	'ActiveDocument',
	'ActivePresentation',
	'ActiveSheet',
	'ActiveWindow',
	'ActiveWorkbook',
	'Calculate',
	'Cells',
	'Charts',
	'Columns',
	'Documents',
	'Evaluate',
	'Intersect',
	'Names',
	'Presentations',
	'Range',
	'Rows',
	'Selection',
	'Sheets',
	'ThisDocument',
	'ThisWorkbook',
	'Union',
	'Workbooks',
	'WorksheetFunction',
	'Worksheets',
];

/** The options with every default filled in. */
export interface ResolvedOptions {
	readonly helpersImport: string;
	readonly hostImport: string;
	readonly hostGlobals: readonly string[];
	readonly naming: 'keep' | 'camelCase';
	readonly overflowChecks: boolean;
	readonly sourceMap: boolean;
	readonly constants: Readonly<Record<string, number | string | boolean>> | undefined;
}

export const resolveOptions = (o: TranslateOptions = {}): ResolvedOptions => ({
	helpersImport: o.helpersImport ?? 'vba-to-js/helpers',
	hostImport: o.hostImport ?? './host',
	hostGlobals: o.hostGlobals ?? OFFICE_HOST_GLOBALS,
	naming: o.naming ?? 'keep',
	overflowChecks: o.overflowChecks ?? false,
	sourceMap: o.sourceMap ?? true,
	constants: o.constants,
});
