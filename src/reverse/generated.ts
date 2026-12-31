// The modules the substitutes add to a project: the support module (small VBA functions such as
// `ArrayPush` that several substitutes call) and generated class modules (what a closure
// becomes). Their names come from the program's `NameAllocator`, so they never take a name the
// TypeScript uses, and they are written after every file's own module.
import type { ResolvedReverseOptions, ReversedModule } from './options';
import type { NameAllocator } from './names-alloc';
import { verifyVbaOutput, type PlannedProcedure } from './output';
import { SupportLibrary } from './support';

/** A class module a substitute adds; its lines are asked for once every file is written. */
export interface GeneratedClass {
	readonly name: string;
	readonly procedures: readonly PlannedProcedure[];
	/** The members of the class (after the header), one line each, already indented. */
	render(): readonly string[];
}

/** The header every exported class module starts with. */
export function classHeader(name: string): string[] {
	return [
		'VERSION 1.0 CLASS',
		'BEGIN',
		"  MultiUse = -1  'True",
		'END',
		`Attribute VB_Name = "${name}"`,
		'Attribute VB_GlobalNameSpace = False',
		'Attribute VB_Creatable = False',
		'Attribute VB_PredeclaredId = False',
		'Attribute VB_Exposed = False',
	];
}

export class GeneratedModules {
	readonly support: SupportLibrary;
	private readonly classes: GeneratedClass[] = [];

	constructor(
		/** Every name the program's files use, and the names generated so far. */
		readonly names: NameAllocator,
		private readonly options: ResolvedReverseOptions,
	) {
		this.support = new SupportLibrary(names);
	}

	private readonly inits = new Map<string, string>();

	/** The procedure a class's constructor with parameters becomes (`Init`, unless taken). */
	initName(cls: string): string {
		const key = cls.toLowerCase();
		let name = this.inits.get(key);
		if (!name) {
			name = this.names.fresh('Init');
			this.inits.set(key, name);
		}
		return name;
	}

	private readonly initialisers = new Map<string, { flag: string; sub: string }>();

	/** The initialiser of a hand-written module: its flag and its procedure. */
	initialiser(module: string): { readonly flag: string; readonly sub: string } {
		const key = module.toLowerCase();
		let names = this.initialisers.get(key);
		if (!names) {
			names = { flag: this.names.fresh('initialised'), sub: this.names.fresh('Initialise') };
			this.initialisers.set(key, names);
		}
		return names;
	}

	/** The function that gives the fields of an object to console.log, null while nothing prints one. */
	shownFields: string | null = null;

	/** The most arguments that a call through a function value passes. */
	applied = 3;

	/** Notes a call through a function value: a function may be given more than it takes. */
	apply(count: number): void {
		this.applied = Math.max(this.applied, count);
	}

	/** Adds a class module; `preferred` is the name it gets unless that name is taken. */
	addClass(
		preferred: string,
		render: () => readonly string[],
		procedures: readonly PlannedProcedure[] = [],
	): GeneratedClass {
		const cls: GeneratedClass = { name: this.names.fresh(preferred), render, procedures };
		this.classes.push(cls);
		return cls;
	}

	/** The modules to add to the result, in the order they were first needed. */
	modules(): ReversedModule[] {
		const nl = this.options.newline;
		const out: ReversedModule[] = [];
		for (const c of this.classes) {
			const code = [...classHeader(c.name), ...c.render()].join(nl) + nl;
			verifyVbaOutput(code, 'class', c.procedures);
			out.push({
				name: c.name,
				fileName: `${c.name}.cls`,
				kind: 'class',
				code,
				diagnostics: [],
			});
		}
		const support = this.support.render(this.options.indent);
		if (support) {
			const code = support.join(nl) + nl;
			verifyVbaOutput(code, 'standard', this.support.procedures());
			out.push({
				name: this.support.name,
				fileName: `${this.support.name}.bas`,
				kind: 'standard',
				code,
				diagnostics: [],
			});
		}
		return out;
	}
}
