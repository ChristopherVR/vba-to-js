// Runs a parsed command line: reads the files, calls `translateModules` or `reverseModules` (a
// folder is one project, so calls and types across its modules are known), writes the results
// and prints every diagnostic as `file:line:column: severity code: message`.
import { extname } from 'node:path';
import { reverseModules, type ReverseOptions, type TsModuleInput } from '../reverse/index';
import {
	translateModules,
	type Diagnostic,
	type TranslateOptions,
	type VbaModuleInput,
} from '../translate/index';
import { USAGE, UsageError, parseArgs, type CliCommand } from './args';
import { collectFiles, readText, vbaModuleName, writeText } from './files';

/** Where the CLI prints. */
export interface CliOutput {
	readonly stdout: (text: string) => void;
	readonly stderr: (text: string) => void;
}

/** One output file. */
interface Written {
	readonly fileName: string;
	readonly code: string;
}

/**
 * Runs the CLI on `argv` (the arguments after the program name). Returns the exit code: 0 when
 * everything translated, 1 when a module has an error diagnostic, 2 for a bad command line.
 */
export function runCli(argv: readonly string[], output: CliOutput): number {
	let cmd: CliCommand;
	try {
		cmd = parseArgs(argv);
	} catch (e) {
		if (!(e instanceof UsageError)) throw e;
		output.stderr(`${e.message}\n\n${USAGE}`);
		return 2;
	}
	if (cmd.command === 'help') {
		output.stdout(USAGE);
		return 0;
	}
	const { files, diagnostics, ansi } = cmd.command === 'translate' ? translate(cmd) : reverse(cmd);
	if (cmd.out === null && files.length !== 1) {
		output.stderr(`${files.length} modules: give --out <dir> to write them\n`);
		return 2;
	}
	for (const d of diagnostics) {
		output.stderr(
			`${d.module}:${d.span.start.line}:${d.span.start.column}: ${d.severity} ${d.code}: ${d.message}\n`,
		);
	}
	for (const f of files) {
		if (cmd.out === null) output.stdout(f.code);
		else if (!writeText(cmd.out, f.fileName, f.code, ansi)) {
			output.stderr(`${f.fileName}: written as UTF-8; the VBA editor reads ANSI\n`);
		}
	}
	return diagnostics.some((d) => d.severity === 'error') ? 1 : 0;
}

interface Result {
	readonly files: readonly Written[];
	readonly diagnostics: readonly Diagnostic[];
	/** Whether the files are VBA, written in the ANSI code page. */
	readonly ansi: boolean;
}

function translate(cmd: CliCommand): Result {
	const inputs = collectFiles(cmd.inputs, ['.bas', '.cls']).map((path): VbaModuleInput => {
		const source = readText(path);
		const isClass =
			extname(path).toLowerCase() === '.cls' || /^VERSION\s+[\d.]+\s+CLASS/im.test(source);
		return { name: vbaModuleName(path, source), kind: isClass ? 'class' : 'standard', source };
	});
	const options: TranslateOptions = {
		sourceMap: false,
		...(cmd.helpers ? { helpersImport: cmd.helpers } : {}),
		...(cmd.host ? { hostImport: cmd.host } : {}),
		...(cmd.camelCase ? { naming: 'camelCase' as const } : {}),
	};
	const result = translateModules(inputs, options);
	return { files: result.modules, diagnostics: result.diagnostics, ansi: false };
}

function reverse(cmd: CliCommand): Result {
	const inputs = collectFiles(cmd.inputs, ['.ts']).map((path): TsModuleInput => ({
		fileName: path.replace(/^.*[\\/]/, ''),
		source: readText(path),
	}));
	const options: ReverseOptions = cmd.helpers ? { helpersModule: cmd.helpers } : {};
	const result = reverseModules(inputs, options);
	return { files: result.modules, diagnostics: result.diagnostics, ansi: true };
}
