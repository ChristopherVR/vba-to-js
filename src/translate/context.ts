// What the translators of one module share (the module context) and what the statement and
// expression translators of one procedure share (the procedure context).
import type { Expression, Span, Statement, WithStatement } from 'vba-interpreter/lang';
import type {
	BoundModule,
	BoundProcedure,
	BoundProgram,
	ConstSymbol,
	ParamSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import { isJsMachinery, tsIdentifier } from '../bridge/names';
import type { CommentIndex } from '../front/comments';
import type { DiagnosticBag } from '../front/diagnostics';
import type { VbaProject } from '../front/project';
import { id, member, type Expr, type SourceAt, type Stmt } from '../ts/ast';
import type { ProgramFacts } from './analysis';
import type { ObjectFlow } from './async/flow';
import type { WaitTags } from './async/tags';
import type { DirectReturns } from './direct';
import type { GeneratedNames, ProgramNames } from './generated';
import type { ImportSet } from './imports';
import type { JumpTranslator } from './jumps';
import type { ResolvedOptions } from './options';
import type { TypeMapper } from './types';

/** A VBA variable, parameter or procedure name as TypeScript: the naming option, then the encoding. */
export function valueName(name: string, naming: 'keep' | 'camelCase'): string {
	return tsIdentifier(naming === 'camelCase' ? name.charAt(0).toLowerCase() + name.slice(1) : name);
}

/** The module being translated and the services its translators share. */
export class ModuleContext {
	constructor(
		readonly project: VbaProject,
		readonly module: BoundModule,
		readonly options: ResolvedOptions,
		readonly imports: ImportSet,
		readonly types: TypeMapper,
		readonly bag: DiagnosticBag,
		readonly comments: CommentIndex,
		/** Project-wide facts: Ref parameters, Ref cells, variables other modules assign. */
		readonly facts: ProgramFacts,
		/** The names the translator makes up, per module. */
		readonly programNames: ProgramNames,
		/** What may wait on the host, in an asynchronous translation. */
		/** Which Variants can hold an object. */
		readonly objects: ObjectFlow,
		readonly waits?: WaitTags | undefined,
		/** How many loops a statement that fails under Resume Next leaves (see `joinedEnds`). */
		readonly leaves: ReadonlyMap<Statement, number> = new Map(),
	) {}

	/** The made-up module-level names of this module (or of `module`, which owns them). */
	generated(module: string = this.module.name): GeneratedNames {
		return this.programNames.of(module);
	}

	get bound(): BoundProgram {
		return this.project.bound;
	}

	/** True in a class (or form) module: members live on `this`. */
	get isClass(): boolean {
		return this.module.perInstance;
	}

	/** True in a form module, whose undeclared names are members of its host object. */
	get isForm(): boolean {
		return this.module.kind === 'form';
	}

	/** Option Compare Text. */
	get compareText(): boolean {
		return this.module.options.compareText;
	}

	/** The TypeScript name of a variable, parameter or procedure. */
	valueName(name: string): string {
		return valueName(name, this.options.naming);
	}

	private names: ReadonlySet<string> | undefined;

	/**
	 * The lower-case TypeScript names the module declares (variables, constants, enums, types,
	 * procedures, declares), the program's modules and `host`, which a generated local must not
	 * take. Built once per module.
	 */
	get moduleNames(): ReadonlySet<string> {
		if (this.names === undefined) {
			const m = this.module;
			const symbols = [...m.variables, ...m.consts, ...m.enums, ...m.udts, ...m.declares];
			const names = [...symbols.map((s) => s.name), ...m.groups.keys()];
			this.names = new Set([
				...names.map((n) => this.valueName(n).toLowerCase()),
				// Other modules (namespace imports) and the host object are names in scope too.
				...this.bound.modules.map((o) => o.name.toLowerCase()),
				'host',
			]);
		}
		return this.names;
	}

	private values: ReadonlySet<string> | undefined;

	/** Explicit references to this module, without a circular self-import.
	 * A local alias already preserves qualification where the binding is shadowed. */
	readonly scopeMembers = new Map<string, 'variable' | 'procedure'>();
	private localNames?: Set<string>;
	private matchingName?: boolean;

	qualified(name: string, kind: 'variable' | 'procedure'): Expr {
		const m = this.module;
		this.matchingName ??= !m.ast.members.some(
			(a) =>
				a.kind === 'AttributeStatement' &&
				a.name.toLowerCase() === 'vb_name' &&
				a.values[0]?.kind === 'StringLiteral' &&
				a.values[0].value !== m.name,
		);
		if (
			this.isClass ||
			!this.matchingName ||
			tsIdentifier(m.name) !== m.name ||
			isJsMachinery(name) ||
			m.members.has(m.name.toLowerCase())
		)
			return id(name);
		this.localNames ??= new Set(
			m.procedures.flatMap((p) =>
				[...p.params, ...p.locals, ...p.consts, ...p.statics].map((s) =>
					this.valueName(s.name).toLowerCase(),
				),
			),
		);
		if (this.localNames.has(m.name.toLowerCase()) || this.localNames.has(name.toLowerCase()))
			return id(name);
		this.scopeMembers.set(name, kind);
		return member(id(m.name), name);
	}

	/** A module variable or constant can be qualified even when a procedure shadows it. */
	hasModuleValue(tsName: string): boolean {
		this.values ??= new Set(
			[...this.module.variables, ...this.module.consts].map((symbol) =>
				this.valueName(symbol.name).toLowerCase(),
			),
		);
		return this.values.has(tsName.toLowerCase());
	}

	/** Whether a module or class belongs to another module than this one. */
	isOther(module: string): boolean {
		return module.toLowerCase() !== this.module.name.toLowerCase();
	}
}

/** A loop a `break` may leave, and the label it needs when it is not the innermost. */
export interface LoopFrame {
	readonly kind: 'For' | 'Do' | 'While';
	label: string | undefined;
}

export type LocalBinding = ConstSymbol | ParamSymbol | VariableSymbol;

/** The procedure being translated. */
export class ProcedureContext {
	/** The With blocks open, innermost last: the expression `.member` refers to. */
	readonly withs = new Map<WithStatement, Expr>();
	/** Breakable constructs open, innermost last (`switch` counts, as it captures `break`). */
	readonly breakables: (LoopFrame | 'switch')[] = [];
	/** The name of the result variable, or null when results are returned directly. */
	resultName: string | null = null;
	/** Names in use in the procedure (locals, parameters, generated names). */
	readonly used = new Set<string>();
	readonly localNames = new Map<LocalBinding, string>();
	/** The cells of the ByVal parameters and the result whose address is taken. */
	readonly places = new Map<ParamSymbol | VariableSymbol, string>();
	/** Locals declared at the top of the function rather than where their `Dim` is. */
	readonly hoisted = new Set<VariableSymbol>();
	/** Local widths can be needed before the translated error-handling body. */
	hoistConstants = false;
	/** Storage sampled at statement boundaries in projects with termination hooks. */
	objectSlots: Expr[] | undefined;
	/** Operands that live until their statement ends, there (`held.ts`). */
	operands = new Set<Expression>();
	/** The objects made for a call that terminate before others of their statement. */
	receivers = new Set<Expression>();
	/** Locals the translated code names (an undeclared name read from the host object is not). */
	readonly referenced = new Set<VariableSymbol>();
	/** Set when results are returned directly (`return x`) instead of through a result variable. */
	direct: DirectReturns | null = null;
	/** Labels, jumps and error handling. */
	jumps!: JumpTranslator;
	/** Statements written before each `return` (`Err.Clear()` while an error handler runs). */
	exitPrefix: () => Stmt[] = () => [];
	/** Statements written after the body's last statement (GoSub targets as nested functions). */
	readonly trailer: Stmt[] = [];
	/** What `Exit Function` returns: the result variable, or the default value. */
	returnValue: () => Expr | undefined = () => undefined;

	constructor(
		readonly ctx: ModuleContext,
		readonly procedure: BoundProcedure,
	) {
		const locals = [...procedure.params, ...procedure.locals, ...procedure.consts];
		for (const local of locals) this.used.add(ctx.valueName(local.name).toLowerCase());
		if (ctx.isClass) return; // A class reads its fields through this, not a lexical name.
		for (const local of locals) {
			if (!ctx.hasModuleValue(ctx.valueName(local.name))) continue;
			// A VBA qualifier can still reach the module value. In TypeScript its name is lexical,
			// so give the inner binding a different name, including all declarations and uses.
			const name = this.fresh(`${local.name}Local`, true);
			ctx.imports.reserveLocal(name);
			this.localNames.set(local, name);
		}
	}

	localName(symbol: LocalBinding): string {
		return this.localNames.get(symbol) ?? this.ctx.valueName(symbol.name);
	}

	/**
	 * A fresh local name based on `base` (a VBA name or a made-up one): `base`, else `base2`, ...,
	 * never a name a variable, parameter or module-level name of the procedure is written as.
	 */
	fresh(base: string, avoidImports = false): string {
		const encode = avoidImports ? (name: string) => this.ctx.valueName(name) : tsIdentifier;
		let name = encode(base);
		for (
			let i = 2;
			this.used.has(name.toLowerCase()) ||
			this.ctx.moduleNames.has(name.toLowerCase()) ||
			(avoidImports && this.ctx.imports.isTaken(name)) ||
			name.toLowerCase() === this.ctx.module.name.toLowerCase();
			i++
		) {
			name = encode(`${base}${i}`);
		}
		this.used.add(name.toLowerCase());
		return name;
	}

	/** A fresh loop label. */
	label(base: string): string {
		return this.fresh(`${base}Loop`);
	}

	/** `Exit Sub`, `Exit Function`, `Exit Property`: a return (clearing Err in a handler). */
	exitStatement(s: { readonly span: Span }): Stmt[] {
		const out: Stmt[] = this.exitPrefix();
		out.push({ kind: 'return', value: this.returnValue(), at: at(s.span) });
		return out;
	}
}

/** The VBA position of a span, for the source map. */
export const at = (span: Span): SourceAt => ({ line: span.start.line, column: span.start.column });

/** An expression as the statement of the VBA it stands for. */
export const spanned = (expr: Expr, s: { readonly span: Span }): Stmt => ({
	kind: 'expr',
	expr,
	at: at(s.span),
});
