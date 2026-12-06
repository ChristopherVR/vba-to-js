// The reverse translator's entry: every file is parsed first (one module's writing needs what
// the others declare), then each is written as a VBA module.
import { HELPERS_MODULE } from '../bridge/names';
import { moduleNameProblem } from '../bridge/vba-names';
import { DiagnosticBag, START, type Diagnostic } from '../front/diagnostics';
import { ModuleContext } from './context';
import { ModuleWriter } from './module';
import type {
	ResolvedReverseOptions,
	ReversedModule,
	ReverseOptions,
	ReverseResult,
	TsModuleInput,
} from './options';
import { ProgramInfo } from './program-info';
import { parseTs } from './source';

/** At most this many files in one call. */
export const MAX_FILES = 10_000;

function resolve(options: ReverseOptions): ResolvedReverseOptions {
	return {
		helpersModule: options.helpersModule ?? HELPERS_MODULE,
		indent: options.indent ?? '    ',
		newline: options.newline ?? '\r\n',
	};
}

/**
 * Writes TypeScript files (the translator's output, or hand-written code in the documented
 * subset) back as VBA modules. Constructs outside the subset are reported with their TypeScript
 * span and written as a VBA comment, so the result says where it is incomplete.
 */
export function reverseModules(
	inputs: readonly TsModuleInput[],
	options: ReverseOptions = {},
): ReverseResult {
	if (inputs.length > MAX_FILES)
		throw new RangeError(`At most ${MAX_FILES} files can be reversed at once`);
	const resolved = resolve(options);
	const bags = inputs.map((i) => new DiagnosticBag(i.fileName));
	const files = inputs.map((i, k) => ({
		fileName: i.fileName,
		source: parseTs(i.source, bags[k] as DiagnosticBag),
	}));
	const program = new ProgramInfo(files);
	const seen = new Set<string>();
	const modules: ReversedModule[] = [];
	program.files.forEach((info, k) => {
		const bag = bags[k] as DiagnosticBag;
		// The module name becomes a file name: a bad one, or one another file has, is not written.
		const problem =
			moduleNameProblem(info.name) ??
			(seen.has(info.name.toLowerCase()) ? 'another file gives the same module name' : null);
		if (problem !== null) {
			bag.error('name', `Module ${JSON.stringify(info.name)} was not written: ${problem}`, START);
			return;
		}
		seen.add(info.name.toLowerCase());
		const ctx = new ModuleContext(info, program, bag, resolved);
		new ModuleWriter(ctx).write();
		modules.push({
			name: info.name,
			fileName: `${info.name}.${info.kind === 'class' ? 'cls' : 'bas'}`,
			kind: info.kind,
			code: ctx.writer.text(),
			diagnostics: bag.items,
		});
	});
	const diagnostics: Diagnostic[] = bags.flatMap((b) => b.items);
	return { modules, diagnostics };
}

/**
 * Writes one TypeScript file back as a VBA module. When the module cannot be written (its name is
 * not a VBA identifier), `fileName` and `code` are empty and the diagnostics say why.
 */
export function reverseModule(input: TsModuleInput, options: ReverseOptions = {}): ReversedModule {
	const result = reverseModules([input], options);
	return (
		result.modules[0] ?? {
			name: '',
			fileName: '',
			kind: 'standard',
			code: '',
			diagnostics: result.diagnostics,
		}
	);
}
