// The command line: `vba-to-js translate <file.bas|.cls|dir>... [--out dir]` and
// `vba-to-js reverse <file.ts|dir>... [--out dir]`, with the options that pass through to
// `translateModules` and `reverseModules`.

/** What the command line asks for. */
export interface CliCommand {
	readonly command: 'translate' | 'reverse' | 'help';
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
}

export const USAGE = `Usage:
  vba-to-js translate <file.bas|file.cls|dir>... [--out dir] [--helpers spec] [--host spec] [--camel-case]
  vba-to-js reverse <file.ts|dir>... [--out dir] [--helpers spec]

translate  VBA modules to readable TypeScript (one .ts per module).
reverse    TypeScript written by translate, or the documented subset, back to VBA (.bas/.cls).

  --out dir       write the files into dir (needed for more than one module; else standard output)
  --helpers spec  the module the helpers are imported from (default vba-to-js/helpers)
  --host spec     the module that exports the host object (default ./host)
  --camel-case    camel-case procedure and variable names (does not translate back to the same VBA)
`;

/** A command line that cannot be run, with the reason. */
export class UsageError extends Error {}

/** Reads the arguments after the program name. */
export function parseArgs(argv: readonly string[]): CliCommand {
	const [command, ...rest] = argv;
	if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
		return { command: 'help', inputs: [], out: null, helpers: null, host: null, camelCase: false };
	}
	if (command !== 'translate' && command !== 'reverse')
		throw new UsageError(`Unknown command: ${command}`);
	const inputs: string[] = [];
	const values: Record<'out' | 'helpers' | 'host', string | null> = {
		out: null,
		helpers: null,
		host: null,
	};
	let camelCase = false;
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i] as string;
		const option = /^--(out|helpers|host)(?:=(.*))?$/.exec(arg);
		if (option) {
			const name = option[1] as 'out' | 'helpers' | 'host';
			const value = option[2] ?? rest[++i];
			if (value === undefined || value === '') throw new UsageError(`--${name} needs a value`);
			if (name === 'host' && command === 'reverse')
				throw new UsageError('--host is a translate option');
			values[name] = value;
		} else if (arg === '--camel-case' && command === 'translate') camelCase = true;
		else if (arg.startsWith('--')) throw new UsageError(`Unknown option: ${arg}`);
		else inputs.push(arg);
	}
	if (inputs.length === 0) throw new UsageError(`${command} needs a file or folder`);
	return { command, inputs, ...values, camelCase };
}
