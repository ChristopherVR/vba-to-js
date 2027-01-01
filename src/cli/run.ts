// Runs a parsed command line: reads the files, calls `translateModules`, `reverseModules` or
// `compileToModule` (a folder is one project, so calls and types across its modules are known),
// writes the results and prints every diagnostic as `file:line:column: severity code: message`.
import { basename } from 'node:path';
import { compileToModule } from '../compile/index';
import { reverseModules, type ReverseOptions, type TsModuleInput } from '../reverse/index';
import { translateModules, type TranslateOptions, type VbaModuleInput } from '../translate/index';
import { moduleKinds, type VbaFile } from './module-kind';
import { USAGE, UsageError, parseArgs, type CliCommand } from './args';
import { CodePage } from './code-page';
import { belowCommonFolder, collectFiles, readText, UnsafePathError, vbaModuleName, writeText } from './files';

/** Where the CLI prints. */
export interface CliOutput {
	readonly stdout: (text: string) => void;
	readonly stderr: (text: string) => void;
}

/** What a diagnostic printed by the CLI has (both diagnostic shapes fit). */
interface Reported {
	readonly severity: string;
	readonly code: string;
	readonly message: string;
	readonly module: string;
	readonly span: { readonly start: { readonly line: number; readonly column: number } };
}

/** What a command produced. */
interface Result {
	/** The main outputs: one per module (or the one program). */
	readonly files: readonly { readonly fileName: string; readonly code: string }[];
	/** Files written beside them when there is a folder to write to (vba-helpers.js). */
	readonly support: readonly { readonly fileName: string; readonly code: string }[];
	readonly diagnostics: readonly Reported[];
	/** Whether the files are VBA, written in the ANSI code page. */
	readonly ansi: boolean;
}

/**
 * Runs the CLI on `argv` (the arguments after the program name). Resolves to the exit code: 0
 * when everything translated, 1 when a module has an error diagnostic, 2 for a bad command line.
 */
export async function runCli(argv: readonly string[], output: CliOutput): Promise<number> {
	let cmd: CliCommand;
	try {
		cmd = parseArgs(argv);
		codePage(cmd);
	} catch (e) {
		if (!(e instanceof UsageError)) throw e;
		output.stderr(`${e.message}\n\n${USAGE}`);
		return 2;
	}
	if (cmd.command === 'help') {
		output.stdout(USAGE);
		return 0;
	}
	const result =
		cmd.command === 'translate'
			? translate(cmd)
			: cmd.command === 'reverse'
				? reverse(cmd)
				: await compile(cmd);
	if (cmd.out === null && result.files.length !== 1) {
		output.stderr(`${result.files.length} modules: give --out <dir> to write them\n`);
		return 2;
	}
	if (
		cmd.command === 'translate' &&
		cmd.out === null &&
		!cmd.importHelpers &&
		!cmd.helpers &&
		/^import /m.test(result.files[0]?.code ?? '')
	) {
		output.stderr(
			'translate: give --out <dir> to write standalone TypeScript and its support files\n',
		);
		return 2;
	}
	for (const d of result.diagnostics) {
		output.stderr(
			printable(
				`${d.module}:${d.span.start.line}:${d.span.start.column}: ${d.severity} ${d.code}: ${d.message}`,
			) + '\n',
		);
	}
	let failed = result.diagnostics.some((d) => d.severity === 'error');
	if (
		cmd.command === 'compile' &&
		!cmd.globalObject &&
		result.diagnostics.some((d) => UNDECLARED.has(d.code))
	)
		output.stderr(
			'compile: if these names belong to the application (Range, xlUp), give --global-object\n',
		);
	const out = cmd.out;
	if (out === null) output.stdout(result.files[0]?.code ?? '');
	else {
		for (const f of [...result.files, ...result.support]) {
			try {
				if (!writeText(out, f.fileName, f.code, result.ansi ? codePage(cmd) : null)) {
					output.stderr(
						`${f.fileName}: written as UTF-8, which the VBA editor does not read: it has characters that are not in the code page (see --code-page)\n`,
					);
				}
			} catch (e) {
				if (!(e instanceof UnsafePathError)) throw e;
				output.stderr(`${printable(e.message)}\n`);
				failed = true;
			}
		}
	}
	return failed ? 1 : 0;
}

/** The errors of a name the project does not declare. */
const UNDECLARED: ReadonlySet<string> = new Set([
	'variable-not-defined',
	'sub-or-function-not-defined',
]);

/** Text for the terminal: control characters (escape sequences, line breaks) shown as `?`. */
const printable = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');

const codePage = (cmd: CliCommand): CodePage => new CodePage(cmd.codePage ?? undefined);

/** The VBA modules under the command's inputs. */
function vbaInputs(cmd: CliCommand): VbaModuleInput[] {
	const files = collectFiles(cmd.inputs, ['.bas', '.cls', '.frm']).map((path): VbaFile => {
		const source = readText(path, codePage(cmd));
		return { path, name: vbaModuleName(path, source), source };
	});
	const kinds = moduleKinds(files);
	return files.map(({ name, source }, i) => ({ name, kind: kinds[i] ?? 'standard', source }));
}

function translate(cmd: CliCommand): Result {
	const standalone = !cmd.importHelpers && !cmd.helpers;
	const options: TranslateOptions = {
		sourceMap: false,
		helpers: standalone ? 'standalone' : 'import',
		...(cmd.helpers ? { helpersImport: cmd.helpers } : {}),
		...(cmd.host ? { hostImport: cmd.host } : {}),
		async: cmd.async,
		...(cmd.camelCase ? { naming: 'camelCase' as const } : {}),
		...(cmd.exactNumbers ? { exactNumbers: cmd.exactNumbers } : {}),
	};
	const result = translateModules(vbaInputs(cmd), options);
	return {
		files: result.modules,
		support: result.support,
		diagnostics: result.diagnostics,
		ansi: false,
	};
}

function reverse(cmd: CliCommand): Result {
	// A folder without any TypeScript is one of plain JavaScript.
	const paths = cmd.inputs.flatMap((input) => {
		const typed = collectFiles([input], ['.ts']);
		return typed.length ? typed : collectFiles([input], ['.js', '.cjs', '.mjs']);
	});
	// (With their folders, which the imports name.)
	const names = belowCommonFolder(paths);
	const inputs = paths.map((path, i): TsModuleInput => ({
		fileName: names[i] ?? basename(path),
		source: readText(path, codePage(cmd)),
	}));
	const options: ReverseOptions = cmd.helpers ? { helpersModule: cmd.helpers } : {};
	const result = reverseModules(inputs, options);
	return { files: result.modules, support: [], diagnostics: result.diagnostics, ansi: true };
}

async function compile(cmd: CliCommand): Promise<Result> {
	const modules = vbaInputs(cmd);
	const compiled = await compileToModule({
		modules,
		globals: cmd.globals,
		// The sheets and the workbook themselves are given to createProgram.
		documentObjects: modules.filter((m) => m.kind === 'document').map((m) => m.name),
		...(cmd.globalObject ? { globalObject: true } : {}),
	});
	return {
		files: [{ fileName: 'program.js', code: compiled.code }],
		support: [],
		diagnostics: compiled.diagnostics,
		ansi: false,
	};
}
