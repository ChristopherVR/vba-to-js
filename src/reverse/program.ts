// The reverse translator's entry: every file is parsed first (one module's writing needs what
// the others declare), then each is written as a VBA module.
import { HELPERS_MODULE } from '../bridge/names';
import { moduleNameProblem } from '../bridge/vba-names';
import { DiagnosticBag, START, type Diagnostic } from '../front/diagnostics';
import { SharedArrays } from './aliases';
import { withShortLines } from './long-lines';
import { LooseItems } from './loose-items';
import { withoutWaiting } from './async';
import { restoreOrder } from './first';
import { ModuleContext } from './context';
import { fileHeader } from './file-header';
import { flattenPaths } from './file-paths';
import { GeneratedModules } from './generated';
import { legalNames, type Planned } from './legal-names';
import { ModuleWriter } from './module';
import { identifiersIn, NameAllocator } from './names-alloc';
import { qualifyLibrary, vbaIdentifier, withoutMarks } from './own-names';
import { conditionalText, verifyVbaOutput } from './output';
import type {
	ResolvedReverseOptions,
	ReversedModule,
	ReverseOptions,
	ReverseResult,
	TsModuleInput,
} from './options';
import { ownTypeNames } from './desugar/own-type-names';
import { commonModules } from './desugar/common-modules';
import { moduleWrappers } from './desugar/module-wrappers';
import { namespacedClasses } from './desugar/namespaced-classes';
import { classFactories } from './desugar/class-factories';
import { classWrappers } from './desugar/class-wrappers';
import { compiledClasses } from './desugar/compiled-classes';
import { clonedObjects } from './desugar/cloned-objects';
import { constructorFunctions } from './desugar/constructor-functions';
import { ownProperties } from './desugar/own-properties';
import { namedFunctions } from './desugar/named-functions';
import { namedAccessors } from './desugar/named-accessors';
import { objectPrototypes } from './desugar/object-prototypes';
import { isPlain } from './shapes';
import type { VbaType } from './types';
import { madeByHand } from './desugar/made-by-hand';
import { parentObjects } from './desugar/parent-objects';
import { desugar, moduleName, type HandFile, type RegexpForms } from './desugar';
import { isUntyped } from './desugar/files';
import { dropExactMembers } from './exact';
import type { Unshown } from './desugar/shared-lists';
import { openLists } from './desugar/shared-lists/open';
import { namespaceNames } from './desugar/namespace-names';
import { selfCalls } from './desugar/self-calls';
import { splitNamespaces } from './desugar/namespaces';
import { plainSources } from './exports-file';
import { PlainExports } from './exports';
import { nodeModules, supportOf } from './node-modules';
import { ownCallbacks } from './own-callbacks';
import { ProgramInfo } from './program-info';
import { markClasses } from './desugar/class-origin';
import { membersLast } from './early-members';
import { provideOthers } from './substitutes/other-fields';
import { addShownFields } from './substitutes/shown-fields';
import { parseAsObject } from './support-json';
import { inKeyOrder } from './support-order';
import { caughtError } from './support-errors';
import { allRejected, reasonAsObject } from './support-promises';
import type { ListClass } from './support-lists';
import { textsOfObjects } from './support-values';
import { parseTs, type TsSource } from './source';
import { InvalidVbaOutput } from './writer';

const EXTENSIONS = { standard: 'bas', class: 'cls', form: 'frm', document: 'cls' } as const;

/** At most this many files in one call. */
export const MAX_FILES = 10_000;

/** At most this many times a project is written again to share more of its arrays. */
const SHARED_TRIES = 4;

function resolve(options: ReverseOptions): ResolvedReverseOptions {
	if (options.indent !== undefined && !/^[ \t]*$/.test(options.indent))
		throw new RangeError('Indentation must contain only spaces and tabs');
	if (options.newline !== undefined && !['\r\n', '\n', '\r'].includes(options.newline))
		throw new RangeError('The line separator must be CRLF, LF, or CR');
	return {
		vbaOnly: options.vbaOnly ?? false,
		helpersModule: options.helpersModule ?? HELPERS_MODULE,
		indent: options.indent ?? '    ',
		newline: options.newline ?? '\r\n',
	};
}

/** The files that are plain TypeScript, not the translator's output. */
function handWritten(
	files: readonly { fileName: string; readonly source: TsSource }[],
	bags: readonly DiagnosticBag[],
	helpersModule: string,
): HandFile[] {
	return files.flatMap((f, i) => {
		const { program } = f.source;
		if (!program || fileHeader(f.source, helpersModule).translated) return [];
		return [Object.assign(f, { program, bag: bags[i] as DiagnosticBag })];
	});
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
	let first = written(inputs, options, {}, null);
	if (first.lists && errorsIn(first.result)) {
		const plain = written(inputs, options, {}, 'none');
		if (errorsIn(plain.result) < errorsIn(first.result))
			first = first.changesLater ? { ...plain, result: unshared(plain.result) } : plain;
	}
	if (!first.unshown.size) return first.result;
	// Arrays whose changes nothing can show to another name live in objects then, if that helps.
	let unshown: Unshown = first.unshown;
	for (let i = 0; i < SHARED_TRIES; i++) {
		const next = written(inputs, options, {}, unshown);
		if (!next.unshown.size) {
			if (errorsIn(next.result) < errorsIn(first.result)) return next.result;
			if (unshown === 'all') break;
			unshown = 'all';
			continue;
		}
		if (unshown === 'all') break;
		const all: ReadonlySet<string> = new Set([...unshown, ...next.unshown]);
		unshown = all.size > unshown.size ? all : 'all';
	}
	return first.result;
}

/** Says that the arrays of a program had to stay copies, though a function that is kept changes one. */
function unshared({ modules, diagnostics }: ReverseResult): ReverseResult {
	const [first, ...others] = modules;
	if (!first) return { modules, diagnostics };
	const bag = new DiagnosticBag(first.name);
	bag.warning(
		'semantics',
		'A function that is kept changes an array that something else holds too, and here VBA can only copy it: the other holder may not see the change, so keep the array in a field of an object that both have',
		START,
	);
	const [note] = bag.items as [Diagnostic];
	return {
		modules: [{ ...first, diagnostics: [note, ...first.diagnostics] }, ...others],
		diagnostics: [note, ...diagnostics],
	};
}

const errorsIn = ({ diagnostics }: ReverseResult): number =>
	diagnostics.filter((d) => d.severity === 'error').length;

interface Try {
	readonly result: ReverseResult;
	/** The changes of arrays that another name of the array does not see. */
	readonly unshown: ReadonlySet<string>;
	/** Whether arrays live in objects in it. */
	readonly lists: boolean;
	/** Whether copies of them would miss changes that nothing else reports. */
	readonly changesLater: boolean;
}

/**
 * One try; `least` is how regular expressions must be written, and `lists` which arrays need an
 * object to live in, as the try before found out.
 */
function written(
	inputs: readonly TsModuleInput[],
	options: ReverseOptions,
	least: RegexpForms,
	lists: Unshown | 'none' | null,
): Try {
	if (inputs.length > MAX_FILES)
		throw new RangeError(`At most ${MAX_FILES} files can be reversed at once`);
	const resolved = resolve(options);
	// Parse errors are the file's; each module (a file can give several) has its own bag besides.
	const bags = inputs.map((i) => new DiagnosticBag(i.fileName));
	const files = inputs.map((i, k) => ({
		fileName: i.fileName,
		source: parseTs(i.source, bags[k] as DiagnosticBag),
	}));
	for (const f of files) dropExactMembers(f.source.program);
	flattenPaths(files, resolved.helpersModule);
	for (const node of nodeModules(files)) {
		const bag = bags[0] as DiagnosticBag;
		const source = parseTs(node.source, bag);
		supportOf(source.program);
		files.push({ fileName: node.fileName, source });
		bags.push(bag);
	}
	// A namespace is a module of its own, which reports what is wrong with its file.
	const owner = files.map((_, k) => (k < inputs.length ? k : 0));
	for (const { file, from } of splitNamespaces(
		files.map((f) => (fileHeader(f.source, resolved.helpersModule).translated ? null : f)),
	)) {
		files.push(file);
		bags.push(bags[from] as DiagnosticBag);
		owner.push(from);
	}
	for (const { source } of files)
		if (fileHeader(source, resolved.helpersModule).translated) {
			withoutWaiting(source.program, resolved.helpersModule);
			if (source.program) restoreOrder(source.program, resolved.helpersModule);
		}

	// Names a substitute makes up must not be any name the program uses.
	const used = new Set<string>();
	for (const f of files) identifiersIn(f.source.program, used);
	for (const f of files) used.add(moduleName(f.fileName).toLowerCase());
	const names = new NameAllocator(used);
	const byHand = handWritten(files, bags, resolved.helpersModule);
	for (const f of byHand) f.untyped = isUntyped(f);
	moduleWrappers(byHand);
	selfCalls(byHand.map((f) => f.program));
	commonModules(byHand, names);
	namedFunctions(byHand, names);
	compiledClasses(byHand);
	namespacedClasses(byHand, names);
	classFactories(byHand, names);
	classWrappers(byHand, names);
	namespacedClasses(byHand, names);
	for (const { program } of byHand) madeByHand(program);
	clonedObjects(byHand);
	namedAccessors(byHand, names);
	constructorFunctions(byHand);
	ownProperties(byHand, names);
	objectPrototypes(byHand, names);
	parentObjects(byHand, names);
	plainSources(byHand);
	namespaceNames(byHand, names);
	ownTypeNames(byHand, names);
	new PlainExports(byHand, names).run();
	// What a file exports of another one is known now.
	namespaceNames(byHand, names);
	markClasses(byHand.map((f) => f.program));
	const found = desugar(byHand, names, least, lists);
	let program = new ProgramInfo(files, resolved.helpersModule, found);
	if (found.list) {
		const programs = byHand.map((f) => f.program);
		openLists(programs, program.statics, found.list);
		program = new ProgramInfo(files, resolved.helpersModule, found);
	}
	const shared = new SharedArrays(program, names, byHand);
	if (shared.run()) program = new ProgramInfo(files, resolved.helpersModule, found);
	new LooseItems(
		program,
		byHand.map((f) => f.program),
		new Set(byHand.filter((f) => f.untyped).map((f) => f.program)),
	).run();
	ownCallbacks(
		program,
		byHand.map((f) => f.program),
	);
	for (const m of program.files) names.reserve(m.name);
	const generated = new GeneratedModules(names, resolved);
	if (program.hasToString) generated.support.replace(textsOfObjects());
	generated.support.lists = listClasses(program);
	const isAnything = (t: VbaType | null): boolean =>
		!t || (t.name === 'Variant' && isPlain(t) && !t.plain && !t.nan && !t.mixed);
	const fieldsOf = (member: string, test: (t: VbaType | null) => boolean): string[] =>
		[...program.classes.values()].flatMap(({ name, members }) => {
			const m = members.get(member.toLowerCase());
			return m?.kind === 'field' && test(m.type) ? [vbaIdentifier(name)] : [];
		});
	generated.support.named.functionFields = (member) => fieldsOf(member, (t) => !!t?.callable);
	generated.support.named.openFields = (member) =>
		fieldsOf(member, (t) => !t?.callable && isAnything(t));
	provideOthers(program, generated.support);
	if (program.wholeKeys) generated.support.replace(inKeyOrder());
	if (program.errorClass) {
		const { type, range, all } = program.errorKinds;
		const cls = vbaIdentifier(program.errorClass);
		const hasKinds = !!(type ?? range);
		if (hasKinds) generated.support.replace({ CaughtError: caughtError(cls, type, range) });
		generated.support.replace({
			ReasonOf: reasonAsObject(cls, hasKinds),
			AllRejected: allRejected(all ?? cls, !!all),
		});
	}
	if (program.syntaxError)
		generated.support.replace({ JsonParse: parseAsObject(vbaIdentifier(program.syntaxError)) });
	const seen = new Set<string>();
	const modules: ReversedModule[] = [];
	const reported = new Set<number>();
	const planned: Planned = new Map();
	const byFile: Diagnostic[][] = inputs.map(() => []);
	for (const info of program.files) {
		const from = owner[info.file] ?? info.file;
		const fileBag = bags[from] as DiagnosticBag;
		const bag = new DiagnosticBag(fileBag.module);
		// The file's parse errors go with its first module.
		const parse = reported.has(from) ? [] : fileBag.items;
		reported.add(from);
		const report = byFile[from] as Diagnostic[];
		// The module name becomes a file name: a bad one, or one another file has, is not written.
		const problem =
			moduleNameProblem(info.name) ??
			(seen.has(info.name.toLowerCase()) ? 'another file gives the same module name' : null);
		if (problem !== null) {
			bag.error('name', `Module ${JSON.stringify(info.name)} was not written: ${problem}`, START);
			report.push(...parse, ...bag.items);
			continue;
		}
		seen.add(info.name.toLowerCase());
		const ctx = new ModuleContext(info, program, bag, resolved, generated);
		try {
			new ModuleWriter(ctx).write();
			const code = conditionalText(ctx.writer, ctx.basic);
			verifyVbaOutput(code, info.kind, ctx.procedures, ctx.basic);
			planned.set(info.name, ctx.procedures);
			modules.push({
				...(ctx.basic && { basic: true }),
				name: info.name,
				fileName: `${info.name}.${EXTENSIONS[info.kind]}`,
				kind: info.kind,
				code,
				diagnostics: [...parse, ...bag.items],
			});
		} catch (error) {
			if (!(error instanceof InvalidVbaOutput)) throw error;
			bag.error('subset', `Module ${info.name} was not written: ${error.message}`, START);
		}
		report.push(...parse, ...bag.items);
	}
	if (program.needsOwnRegexps && !program.regexps.own)
		return written(inputs, options, { own: true }, lists);
	// A file that gave no module still reports its parse errors.
	inputs.forEach((_, k) => {
		if (!reported.has(k)) (byFile[k] as Diagnostic[]).push(...(bags[k] as DiagnosticBag).items);
	});
	const diagnostics: Diagnostic[] = byFile.flat();
	try {
		addShownFields(modules, program, generated, planned, resolved);
		modules.push(...generated.modules());
		ownNames(modules, program, generated.support.name);
		for (const [name, list] of planned)
			planned.set(
				name,
				list.map((p) => ({ ...p, name: withoutMarks(p.name) })),
			);
		membersLast(modules);
		diagnostics.push(...legalNames(modules, program, names, planned), ...shortLines(modules));
	} catch (error) {
		if (!(error instanceof InvalidVbaOutput)) throw error;
		const bag = new DiagnosticBag('Generated VBA');
		bag.error('subset', `The project was not written: ${error.message}`, START);
		const failed = { modules: [], diagnostics: [...diagnostics, ...bag.items] };
		return {
			result: failed,
			unshown: shared.unshown,
			lists: !!found.list,
			changesLater: !!found.changesLater,
		};
	}
	const result = { modules, diagnostics: diagnostics.map(plainMessage) };
	return {
		result,
		unshown: shared.unshown,
		lists: !!found.list,
		changesLater: !!found.changesLater,
	};
}

const plainMessage = <T extends { readonly message: string }>(d: T): T => {
	const message = withoutMarks(d.message);
	return message === d.message ? d : { ...d, message };
};

/** The classes whose objects hold an array, unless one says itself how it is written as text. */
const listClasses = (program: ProgramInfo): ListClass[] =>
	[...program.collections].flatMap(([key, { kind, field }]) => {
		const cls = program.classes.get(key);
		if (kind !== 'Array' || !cls || cls.members.has('tostring') || cls.members.has('tojson'))
			return [];
		const isShared = cls.name === program.list;
		return [
			{
				cls: vbaIdentifier(cls.name),
				field: vbaIdentifier(field),
				shown: isShared ? null : cls.name,
			},
		];
	});

/** Names the library where a name of the program hides it (own-names.ts). */
function ownNames(modules: ReversedModule[], program: ProgramInfo, support: string): void {
	const translated = new Set(program.files.filter((m) => !m.handwritten).map((m) => m.name));
	const code = qualifyLibrary(modules, support, translated);
	modules.forEach((m, i) => {
		modules[i] = { ...m, code: code[i] as string, diagnostics: m.diagnostics.map(plainMessage) };
	});
}

/** Breaks the lines that are too long for VBA (long-lines.ts). */
function shortLines(modules: ReversedModule[]): Diagnostic[] {
	return modules.flatMap((m, i) => {
		const short = withShortLines(m.code);
		const bag = new DiagnosticBag(m.name);
		if (short.tooLong)
			bag.error(
				'subset',
				`Module ${m.name} has a statement of more than 25 lines, which VBA does not take: fill a long list or text in several steps`,
				START,
			);
		modules[i] = { ...m, code: short.code, diagnostics: [...m.diagnostics, ...bag.items] };
		return bag.items;
	});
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
