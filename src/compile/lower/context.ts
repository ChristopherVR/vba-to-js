// The state lowering shares: program-wide identifiers for every symbol that lives outside a
// procedure (module variables, procedures, classes, UDTs, constants) and the line table, and per
// procedure the frame identifiers, the With temporaries, loop labels and the sync/async choice.
import {
	DoubleConstants,
	type BoundModule,
	type BoundProcedure,
	type BoundProgram,
	type ConstSymbol,
	type DeclareSymbol,
	type EnumMemberSymbol,
	type ParamSymbol,
	type StaticType,
	type UdtSymbol,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import type { Statement } from 'vba-interpreter/lang';
import { joinedEnds } from '../../order/joined-ends';
import { leavesLocked } from '../../order/left-loops';
import type { JsId } from '../ir/nodes';
import { ProgramAnalysis } from './analysis';
import { DebugBuild } from './debug';
import type { LowerOptions } from './options';
import { NameMangler } from './names';
import { Signatures } from './signature';
import type { Repr } from './repr';
import type { LineEntry } from '../abi/line-table';

export { ME } from './internal';
export type { LineEntry, LowerOptions };

/** Where a WithEvents variable's event slot lives: an instance field or a program variable. */
export interface EventSlotIds {
	readonly field: string | null;
	readonly id: JsId | null;
	readonly handlers: JsId;
}

export class ProgramContext {
	readonly doubles = new DoubleConstants();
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
	readonly declares = new Map<DeclareSymbol, JsId>();
	readonly consts = new Map<ConstSymbol | EnumMemberSymbol, JsId>();
	/** `WithEvents` variables: the instance field of their event slot and their handler map. */
	readonly eventSlots = new Map<VariableSymbol, EventSlotIds>();
	/** Module and local constants: their identifier and representation. */
	readonly constReprs = new Map<ConstSymbol | EnumMemberSymbol, Repr>();
	/** Pause points and frames, when the program is compiled with a debugger. */
	readonly debug: DebugBuild | null;
	readonly analysis: ProgramAnalysis;
	readonly sigs: Signatures;
	/** How many loops a statement that fails under Resume Next leaves (see `joinedEnds`). */
	readonly leaves: ReadonlyMap<Statement, number>;

	constructor(
		readonly bound: BoundProgram,
		readonly options: LowerOptions,
	) {
		this.debug = options.debug ? new DebugBuild() : null;
		this.analysis = new ProgramAnalysis(bound, options);
		this.sigs = new Signatures(this);
		this.leaves = options.sourceOf ? joinedEnds(bound, options.sourceOf) : new Map();
	}

	/** Records a statement position; returns its index for `$c.ln`. */
	line(entry: LineEntry): number {
		this.lines.push(entry);
		return this.lines.length - 1;
	}

	isAsync(p: BoundProcedure): boolean {
		return this.analysis.asyncProcs.has(p);
	}

	/** The document module `name` loads as a UserForm on first use. */
	isLazyForm(name: string): boolean {
		return this.options.lazyForms?.has(name.toLowerCase()) ?? false;
	}

	/** Object references are counted (see `ProgramAnalysis`). */
	get lifetimes(): boolean {
		return this.analysis.lifetimes;
	}
}

export class ProcContext {
	readonly names: NameMangler;
	readonly frame = new Map<VariableSymbol | ParamSymbol | ConstSymbol, JsId>();
	/** With block id -> the temporary holding its subject. */
	readonly withTemps = new Map<number, JsId>();
	/** The With blocks whose temporary is a reference to where their record is. */
	readonly withRefs = new Set<number>();
	/** Enclosing loops, innermost last: the VBA loop kind and its JS label. */
	readonly loops: { readonly kind: 'Do' | 'For'; readonly label: JsId }[] = [];
	readonly isAsync: boolean;
	/** True when the body is lowered to the dispatch loop (labels, GoTo, On Error). */
	readonly flat: boolean;
	/** Counts references, releases its locals on exit and collects at the end of statements. */
	readonly lifetime: boolean;
	/**
	 * What its blocks hold, in source order, let go when the procedure leaves: the subjects of With
	 * blocks, the cursors of For Each loops and what they walk that no variable holds. What comes
	 * from a variable or an object expression goes before what an expression gives as a Variant.
	 */
	private readonly blocks: { readonly id: JsId; readonly object: boolean }[] = [];
	/** Borrows (`$.pinE`, `$.hw`) lowered so far: a statement that adds some gives them back. */
	pins = 0;
	/** References to array elements lowered so far: a call that adds some locks their arrays. */
	elements = 0;
	/** The statement being lowered (null outside one, as in a watch). */
	statement: Statement | null = null;
	/** Some local's address key was lowered: the prologue makes their owner. */
	usesFrameKeys = false;

	constructor(
		readonly program: ProgramContext,
		readonly module: BoundModule,
		/** Null while lowering module-level expressions (constants, array bounds, initialisers). */
		private readonly procedure: BoundProcedure | null,
		/** For a debugger's watch: the paused procedure, whose variables are references here. */
		readonly watched: ProcContext | null = null,
	) {
		this.names = (watched ?? program).names.child();
		for (const [s, id] of watched?.frame ?? []) this.frame.set(s, id);
		for (const [block, id] of watched?.withTemps ?? []) this.withTemps.set(block, id);
		for (const block of watched?.withRefs ?? []) this.withRefs.add(block);
		this.isAsync = procedure ? program.isAsync(procedure) : false;
		const f = procedure?.facts;
		this.flat =
			!!f &&
			(f.hasGoTo ||
				f.hasGoSub ||
				f.hasOnGoTo ||
				f.hasOnError ||
				f.hasResume ||
				// Only the dispatch loop can leave a For Each and keep its array locked.
				(!module.basic && leavesLocked(program.bound, procedure as BoundProcedure)));
		this.lifetime = procedure ? program.analysis.lifetimeProcs.has(procedure) : false;
	}

	/** What the procedure's statements do: jump, trap errors. */
	get procFacts(): BoundProcedure['facts'] | undefined {
		return this.procedure?.facts;
	}

	holdBlock(id: JsId, type: StaticType, variable = false): void {
		this.blocks.push({ id, object: variable || type.kind === 'object' });
	}

	get heldBlocks(): JsId[] {
		const objects = this.blocks.filter((b) => b.object);
		return [...objects, ...this.blocks.filter((b) => !b.object)].map((b) => b.id);
	}

	/** The procedure being lowered, or null at module level. */
	get procOrNull(): BoundProcedure | null {
		return this.procedure;
	}

	get proc(): BoundProcedure {
		if (!this.procedure) throw new Error('No procedure in a module-level context');
		return this.procedure;
	}

	get bound(): BoundProgram {
		return this.program.bound;
	}

	/** Temporaries declared at the top of the procedure (With subjects, loop bounds, cursors). */
	readonly temps: JsId[] = [];

	/** A fresh temporary. */
	temp(hint: string): JsId {
		return this.names.mint('temp', hint);
	}

	/** Declares a temporary with the procedure's other variables. */
	declare(id: JsId): JsId {
		this.temps.push(id);
		return id;
	}
}
