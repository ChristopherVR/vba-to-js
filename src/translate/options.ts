// The translator's options and their defaults.
import { STANDALONE_HELPERS } from '../standalone/helpers';

/** How the translator writes TypeScript. Every option has a default. */
export interface TranslateOptions {
	/**
	 * Where the helpers (VBA semantics JavaScript lacks) come from:
	 * - `standalone` (the default): the translation includes `vba-helpers.js`, just the helpers
	 *   the project uses, and `vba-helpers.d.ts`, to write next to the modules; they import
	 *   nothing, so the project runs in any ES2022 engine with nothing installed. Relative imports
	 *   end in `.js`, as ES modules need.
	 * - `import`: modules import `vba-to-js/helpers` (or `helpersImport`), which the project then
	 *   depends on; handy when many projects share one copy.
	 */
	readonly helpers?: 'standalone' | 'import';
	/**
	 * The module specifier of the helpers. Default `./vba-helpers.js` when standalone and
	 * `vba-to-js/helpers` otherwise; giving one implies `helpers: 'import'`.
	 */
	readonly helpersImport?: string;
	/**
	 * The module specifier of the host object, a module the user supplies that exports `host` (an
	 * object with `Application`, `Range`, `ActiveDocument`, ...). Default `./host.js` when
	 * standalone and `./host` otherwise; `vba-host` takes the place of `host` in a project with a
	 * module of that name.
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
	 * Check typed Byte, Integer and Long arithmetic at each operation and Double arithmetic
	 * when its result rounds to Double. Defaults to checking in error-handling code. Set to true, it
	 * also evaluates the right side of `rows(i).Total = Sum()` before it finds the row, so that the
	 * error VBA raises first is the one raised.
	 */
	readonly overflowChecks?: boolean;
	/**
	 * Give JavaScript every digit of a LongLong, Currency or Decimal, which its numbers round past
	 * 15 or 16. Each module then exports `exact` and each class instance has an `exact` property
	 * with the members whose numbers can lose digits (`M.exact.Total()`, `account.exact.Balance`),
	 * and host objects receive exact values. `bigint` gives a LongLong as a BigInt and the other
	 * two as decimal text; `string` gives all three as text. Default: plain numbers, no `exact`.
	 */
	readonly exactNumbers?: 'bigint' | 'string';
	/**
	 * Write asynchronous code: a procedure that reaches the host, a dialog, a file or a member
	 * known only at run time is an `async` function that awaits it, so the host's members and the
	 * file system may answer with Promises. Procedures that reach none stay synchronous. Default
	 * false.
	 */
	readonly async?: boolean;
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
	readonly standalone: boolean;
	/** What relative imports of other modules end in (`.js` when standalone). */
	readonly importSuffix: string;
	readonly helpersImport: string;
	readonly hostImport: string;
	readonly hostGlobals: readonly string[];
	readonly naming: 'keep' | 'camelCase';
	readonly overflowChecks: boolean | undefined;
	readonly exactNumbers: 'bigint' | 'string' | undefined;
	readonly async: boolean;
	readonly sourceMap: boolean;
	readonly constants: Readonly<Record<string, number | string | boolean>> | undefined;
}

/** The host's file, and its name in a project with a module called Host: no VBA name has a `-`. */
const HOST_FILE = 'host';
const OTHER_HOST_FILE = 'vba-host';

/** Whether a module's own file is `host.ts`, whatever its case. */
export function hasHostModule(modules: readonly string[]): boolean {
	return modules.some((name) => name.toLowerCase() === HOST_FILE);
}

/** `modules` are the names of the project's modules, whose files the host's must not be. */
export function resolveOptions(
	o: TranslateOptions = {},
	modules: readonly string[] = [],
): ResolvedOptions {
	const standalone = (o.helpers ?? (o.helpersImport ? 'import' : 'standalone')) === 'standalone';
	const importSuffix = standalone ? '.js' : '';
	const hostFile = hasHostModule(modules) ? OTHER_HOST_FILE : HOST_FILE;
	return {
		standalone,
		importSuffix,
		helpersImport:
			o.helpersImport ?? (standalone ? `./${STANDALONE_HELPERS}.js` : 'vba-to-js/helpers'),
		hostImport: o.hostImport ?? `./${hostFile}${importSuffix}`,
		hostGlobals: o.hostGlobals ?? OFFICE_HOST_GLOBALS,
		naming: o.naming ?? 'keep',
		overflowChecks: o.overflowChecks,
		exactNumbers: o.exactNumbers,
		async: o.async ?? false,
		sourceMap: o.sourceMap ?? true,
		constants: o.constants,
	};
}
