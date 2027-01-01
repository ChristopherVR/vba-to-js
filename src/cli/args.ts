// The command line: `vba-to-js translate <file.bas|.cls|.frm|dir>... [--out dir]` and
// `vba-to-js reverse <file.ts|dir>... [--out dir]`, with the options that pass through to
// `translateModules` and `reverseModules`.

/** What the command line asks for. */
export interface CliCommand {
	readonly command: 'translate' | 'reverse' | 'compile' | 'help';
	/** Files and folders to read. */
	readonly inputs: readonly string[];
	/** The folder to write to; without it the one module is written to standard output. */
	readonly out: string | null;
	/** `--helpers <specifier>`: where translated code imports the helpers from. */
	readonly helpers: string | null;
	/** `--host <specifier>`: where translated code imports `host` from (translate only). */
	readonly host: string | null;
	/** `--camel-case`: lower-case the first letter of procedures and variables (translate only). */
	readonly camelCase: boolean;
	/** `--exact-numbers bigint|string`: export every digit of large numbers (translate only). */
	readonly exactNumbers: 'bigint' | 'string' | null;
	/** `--async`: write async functions that await the host, files and dialogs (translate only). */
	readonly async: boolean;
	/** `--import-helpers`: import `vba-to-js/helpers` instead of writing vba-helpers.js. */
	readonly importHelpers: boolean;
	/** `--code-page 1250`: what the VBA files are in; Windows-1252 unless given. */
	readonly codePage: string | null;
	/** `--global Name` (repeated): host objects the compiled program may name (compile only). */
	readonly globals: readonly string[];
	/** `--global-object`: names declared nowhere are members of the host's (compile only). */
	readonly globalObject: boolean;
}

export const USAGE = `Usage:
  vba-to-js translate <file.bas|file.cls|file.frm|dir>... [--out dir] [--import-helpers] [--helpers spec] [--host spec] [--camel-case] [--exact-numbers form] [--async] [--code-page n]
  vba-to-js compile <file.bas|file.cls|file.frm|dir>... [--out dir] [--global Name]... [--global-object] [--code-page n]
  vba-to-js reverse <file.ts|dir>... [--out dir] [--helpers spec] [--code-page n]

translate  VBA modules to readable TypeScript (one .ts per module).
reverse    TypeScript written by translate, or the documented subset, back to VBA (.bas/.cls/.frm).
compile    VBA modules to one fast, standalone JavaScript module (program.js) that runs them.

  --out dir         write the files into dir (required for multiple modules or TypeScript that imports support files).
                    translate writes vba-helpers.js and vba-helpers.d.ts alongside the source;
                    no converter package is needed to run the resulting JavaScript
  --import-helpers  explicitly opt into a dependency on vba-to-js/helpers; permits standard output
  --helpers spec    the module the helpers are imported from (implies --import-helpers)
  --host spec       the module that exports the host object (default ./host.js, or ./host)
  --camel-case      camel-case procedure and variable names (does not translate back to the same VBA)
  --exact-numbers form
                    add exact members that give JavaScript every digit of a LongLong, Currency or
                    Decimal: form is bigint or string
  --async           write async functions that await the host, dialogs and files, where VBA needs them
  --code-page n     the Windows code page the VBA editor keeps modules in, for reading and writing
                    them: 1252 unless given, 1250, 1251, 932, 936 and so on
  --global Name     a host object the compiled program may name (Application, Sheet1); repeat it for
                    each. The objects themselves are given to createProgram when the program runs
  --global-object   the program names members of its application directly (Range, ActiveSheet, xlUp):
                    a name declared nowhere is looked up on the globalObject given to createProgram
`;

/** A command line that cannot be run, with the reason. */
export class UsageError extends Error {}

/** Reads the arguments after the program name. */
export function parseArgs(argv: readonly string[]): CliCommand {
	const [command, ...rest] = argv;
	const none = {
		inputs: [],
		out: null,
		helpers: null,
		host: null,
		camelCase: false,
		exactNumbers: null,
		async: false,
		importHelpers: false,
		codePage: null,
		globals: [],
		globalObject: false,
	};
	if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
		return { command: 'help', ...none };
	}
	if (command !== 'translate' && command !== 'reverse' && command !== 'compile')
		throw new UsageError(`Unknown command: ${command}`);
	const inputs: string[] = [];
	const values: Record<'out' | 'helpers' | 'host', string | null> = {
		out: null,
		helpers: null,
		host: null,
	};
	const flags = { camelCase: false, async: false, importHelpers: false, globalObject: false };
	let exactNumbers: CliCommand['exactNumbers'] = null;
	const globals: string[] = [];
	let codePage: string | null = null;
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i] as string;
		const global = /^--global(?:=(.*))?$/.exec(arg);
		if (global) {
			if (command !== 'compile') throw new UsageError(`--global is not a ${command} option`);
			const name = global[1] ?? rest[++i];
			if (name === undefined || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name))
				throw new UsageError('--global needs a VBA name (Application, Sheet1)');
			globals.push(name);
			continue;
		}
		const page = /^--code-page(?:=(.*))?$/.exec(arg);
		if (page) {
			codePage = page[1] ?? rest[++i] ?? '';
			if (!/^[\w-]+$/.test(codePage))
				throw new UsageError('--code-page needs a number such as 1250');
			continue;
		}
		const exact = /^--exact-numbers(?:=(.*))?$/.exec(arg);
		if (exact) {
			if (command !== 'translate')
				throw new UsageError(`--exact-numbers is not a ${command} option`);
			const form = exact[1] ?? rest[++i];
			if (form !== 'bigint' && form !== 'string')
				throw new UsageError('--exact-numbers needs bigint or string');
			exactNumbers = form;
			continue;
		}
		const option = /^--(out|helpers|host)(?:=(.*))?$/.exec(arg);
		if (option) {
			const name = option[1] as 'out' | 'helpers' | 'host';
			const value = option[2] ?? rest[++i];
			if (value === undefined || value === '') throw new UsageError(`--${name} needs a value`);
			if (
				name !== 'out' &&
				command !== 'translate' &&
				!(name === 'helpers' && command === 'reverse')
			)
				throw new UsageError(`--${name} is not a ${command} option`);
			values[name] = value;
		} else if (arg === '--camel-case' && command === 'translate') flags.camelCase = true;
		else if (arg === '--async' && command === 'translate') flags.async = true;
		else if (arg === '--import-helpers' && command === 'translate') flags.importHelpers = true;
		else if (arg === '--global-object' && command === 'compile') flags.globalObject = true;
		else if (arg.startsWith('--')) throw new UsageError(`Unknown option: ${arg}`);
		else inputs.push(arg);
	}
	if (inputs.length === 0) throw new UsageError(`${command} needs a file or folder`);
	return { command, inputs, ...values, ...flags, exactNumbers, codePage, globals };
}
