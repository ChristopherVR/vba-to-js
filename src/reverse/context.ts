// The state of writing one module (`ModuleContext`) and one procedure (`ProcedureContext`): the
// diagnostics, the output, the comment cursor, what the imports name, and the variables in scope
// with their VBA types.
import type * as B from '@babel/types';
import { vbaNameOf } from '../bridge/identifiers';
import { vbaIdentifier, vbaMember } from '../bridge/names';
import { vbaNameProblem } from '../bridge/vba-names';
import type { DiagnosticBag } from '../front/diagnostics';
import { CommentCursor } from './comments';
import type { ResolvedReverseOptions } from './options';
import type { ModuleInfo, ProgramInfo } from './program-info';
import { spanOf } from './source';
import type { VbaType } from './types';
import { VbaWriter } from './writer';

/** A variable in scope. */
export interface VarInfo {
	/** The VBA name (a static local keeps its own name, not the hoisted `Proc_name`). */
	readonly vbaName: string;
	readonly type: VbaType;
	/** A `Ref<T>` parameter or a `ref()` cell: `x.value` is the variable. */
	readonly ref: boolean;
	/** A `Const`. */
	readonly constant?: boolean;
	/** A `Static` local the translator hoisted (`this.Tick_n` is `n`). */
	readonly isStatic?: boolean;
}

const lower = (s: string): string => s.toLowerCase();

export class ModuleContext {
	readonly writer: VbaWriter;
	readonly comments: CommentCursor;
	/** Names imported from the helpers module (VBA's library): local name -> exported name. */
	readonly helpers = new Map<string, string>();
	/** Local names imported from other translated modules, with the module they come from. */
	readonly imported = new Map<string, { module: string; name: string }>();
	/** Namespace imports (`import * as ModB from './ModB'`): local name -> module. */
	readonly namespaces = new Map<string, string>();
	/** The local name of the host object (`import { host } from './host'`). */
	readonly hosts = new Set<string>();
	/** Module-level variables (and, in a class, fields) by lower-case TypeScript name. */
	readonly globals = new Map<string, VarInfo>();

	constructor(
		readonly info: ModuleInfo,
		readonly program: ProgramInfo,
		readonly bag: DiagnosticBag,
		readonly options: ResolvedReverseOptions,
	) {
		this.writer = new VbaWriter(options.indent, options.newline);
		this.comments = new CommentCursor(info.source.comments, info.source.lines);
	}

	get isClass(): boolean {
		return this.info.kind === 'class';
	}

	/** Reports TypeScript outside the subset the reverse translator reads. */
	unsupported(node: { loc?: B.SourceLocation | null }, message: string): void {
		this.bag.error('subset', message, spanOf(node));
	}

	/**
	 * A name from a string key (`'a b' = 1` in an enum) as VBA: bracketed when it must be, and
	 * reported when it holds characters VBA cannot (they are replaced).
	 */
	name(name: string, node: { loc?: B.SourceLocation | null }): string {
		const problem = vbaNameProblem(name);
		if (problem !== null)
			this.bag.error('name', `${JSON.stringify(name)} is ${problem}`, spanOf(node));
		return vbaIdentifier(name);
	}

	/** The same for a member name after a dot (`obj.[a b]`, `obj.End`). */
	member(name: string, node: { loc?: B.SourceLocation | null }): string {
		const problem = vbaNameProblem(name);
		if (problem !== null)
			this.bag.error('name', `${JSON.stringify(name)} is ${problem}`, spanOf(node));
		return vbaMember(name);
	}

	/** Reports a construct written as VBA that behaves differently in a corner. */
	semantics(node: { loc?: B.SourceLocation | null }, message: string): void {
		this.bag.warning('semantics', message, spanOf(node));
	}

	/** The type a module-level function of this or another module returns, if known. */
	functionType(name: string): VbaType | null | undefined {
		const own = this.info.functions.get(lower(name));
		if (own !== undefined || this.info.functions.has(lower(name))) return own;
		const from = this.imported.get(name);
		return from
			? this.program.modules.get(lower(from.module))?.functions.get(lower(from.name))
			: undefined;
	}
}

/** The kind of VBA procedure being written. */
export type ProcedureKind = 'Sub' | 'Function' | 'Property Get' | 'Property Let' | 'Property Set';

/** What a labelled loop (or the innermost loop) is in VBA, for `Exit For` / `Exit Do`. */
export interface LoopFrame {
	/** `Select` is a `switch` case, where a bare `break` leaves the case. */
	readonly kind: 'For' | 'Do' | 'Select';
	readonly label: string | null;
}

export class ProcedureContext {
	/** Variables by lower-case TypeScript name (parameters, locals, statics). */
	readonly locals = new Map<string, VarInfo>();
	readonly loops: LoopFrame[] = [];
	/** `With` aliases, innermost last: a member of the alias is written `.Member`. */
	readonly withs: string[] = [];
	/** The variable the translator keeps the result in (`let result`), if any. */
	resultVar: string | null = null;
	/** The type a Function returns. */
	resultType: VbaType | null = null;
	/** Nested functions that are GoSub targets. */
	readonly subroutines = new Set<string>();
	/** In the `catch` of an `On Error GoTo` handler. */
	inHandler = false;
	/** `On Error GoTo` handlers whose code follows the procedure's own statements. */
	readonly handlers: { label: string; body: readonly B.Statement[]; resume: string | null }[] = [];

	constructor(
		readonly module: ModuleContext,
		readonly kind: ProcedureKind,
		/** The VBA procedure name (what `F = x` assigns in a Function). */
		readonly name: string,
	) {}

	/** `Sub`, `Function` or `Property`, as `Exit` and `End` write it. */
	get exitKeyword(): string {
		return this.kind.startsWith('Property') ? 'Property' : this.kind;
	}

	/** Whether the procedure returns a value. */
	get returnsValue(): boolean {
		return this.kind === 'Function' || this.kind === 'Property Get';
	}

	/** A variable in scope: a local, else a module variable or field. */
	lookup(name: string): VarInfo | undefined {
		return this.locals.get(lower(name)) ?? this.module.globals.get(lower(name));
	}

	/** The TypeScript name each VBA name declared here came from, by lower-case VBA name. */
	private readonly vbaNames = new Map<string, string>();

	/**
	 * Declares a variable. With the declaring node, reports a TypeScript name the translator does
	 * not write for any VBA name (`$$x`, `_tmp`), a VBA name it cannot hold, and two TypeScript
	 * names that are one VBA name (`x` and `$$x`, `a` and `A`), which VBA would read as one variable.
	 */
	declare(tsName: string, info: VarInfo, node?: { loc?: B.SourceLocation | null }): void {
		this.locals.set(lower(tsName), info);
		if (!node) return;
		const bag = this.module.bag;
		const decoded = vbaNameOf(tsName);
		const problem = vbaNameProblem(decoded.name);
		if (problem !== null)
			bag.error('name', `${JSON.stringify(decoded.name)} is ${problem}`, spanOf(node));
		else if (!decoded.canonical)
			bag.warning(
				'name',
				`${tsName} is not a name the translator writes; it becomes the VBA name ${info.vbaName}`,
				spanOf(node),
			);
		const key = lower(info.vbaName);
		const prior = this.vbaNames.get(key);
		if (prior !== undefined && prior !== tsName)
			bag.error(
				'name',
				`${prior} and ${tsName} are both the VBA name ${info.vbaName}, which VBA reads as one variable`,
				spanOf(node),
			);
		else this.vbaNames.set(key, tsName);
	}
}
