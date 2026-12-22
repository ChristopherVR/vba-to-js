// The shared front end: vba-interpreter parses and binds the modules (names, calls, types, With
// blocks, diagnostics); this class adds what a source-to-source translator also needs, the
// comments and blank lines of each module. Nothing here resolves a name itself.
import type { ModuleKind } from 'vba-interpreter/lang';
import {
	SEMANTIC_MESSAGES,
	bindProgram,
	type BoundModule,
	type BoundProcedure,
	type BoundProgram,
	type ParamSymbol,
} from 'vba-interpreter/semantic';
import { CommentIndex } from './comments';
import { DiagnosticBag } from './diagnostics';

/** One VBA module as source text. */
export interface VbaModuleInput {
	/** The module name (`Module1`, `Person`). */
	readonly name: string;
	/** `standard` (.bas), `class` (.cls), `document` or `form`. */
	readonly kind: ModuleKind;
	/** The module's source, as exported from the VBA editor or read from a document. */
	readonly source: string;
	/** Opt this module into plain LibreOffice Basic syntax and implicit reference assignment. */
	readonly basic?: boolean;
}

/** How names the project does not declare are resolved. */
export interface ProjectOptions {
	/** Host objects code may name (`Application`, `ThisWorkbook`, `Range`). */
	readonly hostGlobals: readonly string[];
	/** `#Const` values for conditional compilation. */
	readonly constants?: Readonly<Record<string, number | string | boolean>>;
}

/**
 * The value of a Property Let or Set is the procedure's own, also where the declaration does not
 * say ByVal: storing in the parameter never reaches a variable of the caller.
 */
function takeValue(proc: BoundProcedure): void {
	if (proc.kind !== 'PropertyLet' && proc.kind !== 'PropertySet') return;
	const value: { passing: ParamSymbol['passing'] } | undefined = proc.params.at(-1);
	if (value) value.passing = 'ByVal';
}

/** A bound project and, per module, its comments and diagnostics. */
export class VbaProject {
	readonly bound: BoundProgram;
	private readonly comments = new Map<string, CommentIndex>();
	private readonly bags = new Map<string, DiagnosticBag>();

	constructor(
		readonly inputs: readonly VbaModuleInput[],
		options: ProjectOptions,
	) {
		// A form's Load, Unload and undeclared names (its controls, Caption) need a form object.
		const forms = inputs.some((m) => m.kind === 'form');
		this.bound = bindProgram(inputs, {
			...(forms ? { userForms: true, formObjects: true } : {}),
			...(options.constants ? { constants: options.constants } : {}),
			globals: options.hostGlobals,
			globalObject: true,
			projectName: 'VBAProject',
			documentObjects: inputs.filter((m) => m.kind === 'document').map((m) => m.name),
		});
		for (const proc of this.bound.procedures()) takeValue(proc);
		for (const input of inputs) {
			const bag = new DiagnosticBag(input.name);
			this.bags.set(input.name.toLowerCase(), bag);
		}
		for (const d of this.bound.diagnostics) {
			const bag = this.diagnostics(d.module);
			bag.add(d.severity, d.code in SEMANTIC_MESSAGES ? 'semantic' : 'parse', d.message, d.span);
		}
	}

	/** The bound modules, in input order. */
	get modules(): readonly BoundModule[] {
		return this.bound.modules;
	}

	/** The source text of a module. */
	source(module: string): string {
		return this.inputs.find((m) => m.name.toLowerCase() === module.toLowerCase())?.source ?? '';
	}

	/** The comments of a module (created on first use; each comment is handed out once). */
	commentsOf(module: BoundModule): CommentIndex {
		const key = module.name.toLowerCase();
		let index = this.comments.get(key);
		if (!index) {
			index = new CommentIndex(module.ast.trivia, this.source(module.name));
			this.comments.set(key, index);
		}
		return index;
	}

	/** The diagnostics of a module. */
	diagnostics(module: string): DiagnosticBag {
		const key = module.toLowerCase();
		let bag = this.bags.get(key);
		if (!bag) {
			bag = new DiagnosticBag(module);
			this.bags.set(key, bag);
		}
		return bag;
	}
}
