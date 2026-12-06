// The state lowering shares: program-wide identifiers for every symbol that lives outside a
// procedure (module variables, procedures, classes, UDTs, constants) and the line table, and per
// procedure the frame identifiers, the With temporaries, loop labels and the sync/async choice.
import type {
	BoundModule,
	BoundProcedure,
	BoundProgram,
	ConstSymbol,
	EnumMemberSymbol,
	ParamSymbol,
	UdtSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import { internal } from '../ir/build';
import type { JsId } from '../ir/nodes';
import { ProgramAnalysis } from './analysis';
import { NameMangler } from './names';
import { Signatures } from './signature';
import type { Repr } from './repr';

/** One entry per statement: where an error raised there is reported. */
export interface LineEntry {
	readonly module: string;
	readonly line: number;
}

export interface LowerOptions {
	/** Emit `$c.ln = n` before each statement so errors report their line (default true). */
	readonly lineInfo: boolean;
}

export class ProgramContext {
	readonly names = new NameMangler();
	readonly lines: LineEntry[] = [];
	/** Module variables and Static locals of standard and document modules. */
	readonly moduleVars = new Map<VariableSymbol, JsId>();
	/** Instance fields (class module variables and their Static locals): the field key. */
	readonly fields = new Map<VariableSymbol, string>();
	readonly procs = new Map<BoundProcedure, JsId>();
	readonly classes = new Map<BoundModule, JsId>();
	readonly documents = new Map<BoundModule, JsId>();
	readonly udts = new Map<UdtSymbol, JsId>();
	readonly consts = new Map<ConstSymbol | EnumMemberSymbol, JsId>();
	/** Module and local constants: their identifier and representation. */
	readonly constReprs = new Map<ConstSymbol | EnumMemberSymbol, Repr>();
	readonly analysis: ProgramAnalysis;
	readonly sigs: Signatures;

	constructor(
		readonly bound: BoundProgram,
		readonly options: LowerOptions,
	) {
		this.analysis = new ProgramAnalysis(bound);
		this.sigs = new Signatures(this);
	}

	/** Records a statement position; returns its index for `$c.ln`. */
	line(module: string, line: number): number {
		this.lines.push({ module, line });
		return this.lines.length - 1;
	}

	isAsync(p: BoundProcedure): boolean {
		return this.analysis.asyncProcs.has(p);
	}
}

/** The instance a class or document module procedure runs on. */
export const ME = internal('$me');

export class ProcContext {
	readonly names: NameMangler;
	readonly frame = new Map<VariableSymbol | ParamSymbol | ConstSymbol, JsId>();
	/** With block id -> the temporary holding its subject. */
	readonly withTemps = new Map<number, JsId>();
	/** Enclosing loops, innermost last: the VBA loop kind and its JS label. */
	readonly loops: { readonly kind: 'Do' | 'For'; readonly label: JsId }[] = [];
	readonly isAsync: boolean;
	/** True when the body is lowered to the dispatch loop (labels, GoTo, On Error). */
	readonly flat: boolean;

	constructor(
		readonly program: ProgramContext,
		readonly proc: BoundProcedure,
	) {
		this.names = program.names.child();
		this.isAsync = program.isAsync(proc);
		const f = proc.facts;
		this.flat = f.hasGoTo || f.hasGoSub || f.hasOnGoTo || f.hasOnError || f.hasResume;
	}

	get module(): BoundModule {
		return this.proc.module;
	}

	get bound(): BoundProgram {
		return this.program.bound;
	}

	/** A fresh temporary. */
	temp(hint: string): JsId {
		return this.names.mint('temp', hint);
	}
}
