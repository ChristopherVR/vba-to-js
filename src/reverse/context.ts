// The state of writing one module (`ModuleContext`) and one procedure (`ProcedureContext`): the
// diagnostics, the output, the comment cursor, what the imports name, the variables in scope
// with their VBA types, the names already taken, and the lines a substitute needs written before
// the statement being written (`prelude`).
import type * as B from '@babel/types';
import { vbaNameOf } from '../bridge/identifiers';
import { vbaMember } from '../bridge/names';
import { vbaIdentifier } from './own-names';
import { vbaNameProblem } from '../bridge/vba-names';
import type { DiagnosticBag } from '../front/diagnostics';
import { CommentCursor } from './comments';
import { LoopFrame, type ExitFrame, type LoopKind } from './frames';
import type { GeneratedModules } from './generated';
import { moduleMetadata } from './module-metadata';
import type { LambdaSite } from './lambda-site';
import { NameAllocator } from './names-alloc';
import type { PlannedProcedure } from './output';
import { heldMe } from './me-arguments';
import type { ResolvedReverseOptions } from './options';
import type { ProcedureSpec } from './procedure-spec';
import type { ModuleInfo, ProgramInfo } from './program-info';
import { spanOf } from './source';
import { SupportLibrary } from './support';
import type { VbaType } from './types';
import { VbaWriter, type CapturedLine } from './writer';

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
type Located = { loc?: B.SourceLocation | null };

export class ModuleContext {
	readonly basic: boolean;
	readonly compatible: boolean;
	readonly procedures: PlannedProcedure[] = [];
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
	/** Module-level `const` objects of constants written as one constant per property. */
	readonly constObjects = new Map<string, Map<string, string>>();
	/** Procedures a substitute needs (a closure's body), written after the current declaration. */
	readonly pending: ProcedureSpec[] = [];
	/** The module's function values (lambdas and function references), once one is made. */
	lambdas: LambdaSite | null = null;
	/** A hand-written module's initialiser: the flag and the procedure each procedure calls first. */
	moduleInit: { readonly flag: string; readonly sub: string } | null = null;
	/** Field values a hand-written class sets in Class_Initialize. */
	readonly fieldInits: {
		readonly target: string;
		readonly value: B.Expression;
		readonly type: VbaType | null;
	}[] = [];

	constructor(
		readonly info: ModuleInfo,
		readonly program: ProgramInfo,
		readonly bag: DiagnosticBag,
		readonly options: ResolvedReverseOptions,
		/** The modules the substitutes add (support code, closure classes), and the names taken. */
		readonly generated: GeneratedModules,
	) {
		this.writer = new VbaWriter(options.indent, options.newline);
		if (info.handwritten && this.isClass) {
			const { support } = generated;
			const many = (name: string): number | null =>
				SupportLibrary.manyFrom(name) ?? program.restAt.get(name) ?? null;
			this.writer.rewrite = (line) => heldMe(line, many, () => support.call('ObjectOf'));
		}
		this.comments = new CommentCursor(info.comments, info.source.lines);
		const dialect = moduleMetadata(info.source.program);
		this.basic = !!dialect?.basic && !options.vbaOnly;
		this.compatible = this.basic && !!dialect?.compatible;
	}

	get isClass(): boolean {
		return this.info.kind === 'class' || this.info.kind === 'form';
	}

	/** Whether a module is a sheet's or a workbook's: its members need its name before them. */
	isDocumentModule(name: string): boolean {
		return this.program.modules.get(lower(name))?.kind === 'document';
	}

	/** The module of a sheet or a workbook, whose host object is `Me`. */
	get isDocument(): boolean {
		return this.info.kind === 'document';
	}

	get isForm(): boolean {
		return this.info.kind === 'form';
	}

	/** Whether the file is hand-written TypeScript (the translator's own output names its module). */
	get handwritten(): boolean {
		return this.info.handwritten;
	}

	/** Every name the program uses (and the generated ones); module-level names come from here. */
	get names(): NameAllocator {
		return this.generated.names;
	}

	/**
	 * Reports TypeScript the reverse translator has no VBA form for. The message says why, and
	 * what to write instead.
	 */
	unsupported(node: Located, message: string): void {
		this.bag.error('subset', message, spanOf(node));
	}

	/** Reports TypeScript written as a VBA substitute; the message names what behaves differently. */
	substitute(node: Located, message: string): void {
		this.bag.warning('substitute', message, spanOf(node));
	}

	private readonly noted = new Set<string>();

	/** Remembers what was reported once; the function given back forgets what was since. */
	mark(): () => void {
		const noted = [...this.noted];
		return () => {
			this.noted.clear();
			for (const message of noted) this.noted.add(message);
		};
	}

	/** A substitute reported at its first use in the module only (console.log, ...). */
	substituteOnce(node: Located, message: string): void {
		if (this.noted.has(message)) return;
		this.noted.add(message);
		this.substitute(node, `${message} (reported at its first use in the module)`);
	}

	/**
	 * A name from a string key (`'a b' = 1` in an enum) as VBA: bracketed when it must be, and
	 * reported when it holds characters VBA cannot (they are replaced).
	 */
	name(name: string, node: Located): string {
		const problem = vbaNameProblem(name);
		if (problem !== null)
			this.bag.error('name', `${JSON.stringify(name)} is ${problem}`, spanOf(node));
		return vbaIdentifier(name);
	}

	/** The same for a member name after a dot (`obj.[a b]`, `obj.End`). */
	member(name: string, node: Located): string {
		const problem = vbaNameProblem(name);
		if (problem !== null)
			this.bag.error('name', `${JSON.stringify(name)} is ${problem}`, spanOf(node));
		return vbaMember(name);
	}

	/** Decode a qualified interface member only when the interface declares that slot. */
	interfaceMember(name: string, self = false): string {
		if (this.handwritten) return name;
		const split = name.indexOf('$');
		if (split <= 0) {
			// `this.Area()` in a class with `IShape_Area`.
			const of = self
				? this.info.cls?.implements
						.filter((i) => this.program.classes.get(lower(i))?.members.has(lower(name)))
						.at(-1)
				: undefined;
			return of ? `${of}_${name}` : name;
		}
		const owner = name.slice(0, split);
		if (!this.program.classes.get(lower(owner))?.members.has(lower(name))) return name;
		const member = name.slice(split + 1);
		return self && this.info.cls?.implements.includes(owner) ? `${owner}_${member}` : member;
	}

	/** Reports a construct written as VBA that behaves differently in a corner. */
	semantics(node: Located, message: string): void {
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

/** Names of the JavaScript library, which a variable of another case does not hide. */
const GLOBAL =
	/^(?:console|Math|JSON|Object|Array|Number|String|Boolean|Date|Promise|Symbol|Reflect|Proxy|Intl|BigInt|RegExp|(?:Weak)?(?:Map|Set)|\w*Error|isNaN|isFinite|parseInt|parseFloat|structuredClone|globalThis|setTimeout|Infinity|NaN)$/;

/** The kind of VBA procedure being written. */
export type ProcedureKind = 'Sub' | 'Function' | 'Property Get' | 'Property Let' | 'Property Set';

export class ProcedureContext {
	/** Variables by lower-case TypeScript name (parameters, locals, statics). */
	readonly locals = new Map<string, VarInfo>();
	private readonly localSpellings = new WeakMap<VarInfo, string>();
	readonly loops: LoopFrame[] = [];
	/** What a `return` leaves through, innermost last. */
	readonly exits: ExitFrame[] = [];
	/** `With` aliases, innermost last: a member of the alias is written `.Member`. */
	readonly withs: string[] = [];
	/** What the `With` blocks of a state machine hold, by the text that reads it (`subject.value`). */
	readonly subjects = new Map<string, VbaType>();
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
	/** Names taken in the procedure (labels and temporaries the substitutes make). */
	readonly names: NameAllocator;
	/** Lines a substitute needs before the statement being written. */
	prelude: CapturedLine[] = [];
	/** The `On Error GoTo` target of each enclosing hand-written `try`, innermost last. */
	readonly traps: string[] = [];
	/** How many callbacks written in place enclose the statement: each may run many times. */
	callbacks = 0;
	/** Block scopes: what each declaration in them replaced, to put back when the block ends. */
	private readonly scopes: Map<string, VarInfo | undefined>[] = [];
	/** VBA names declared with `Dim` in the procedure, with the type they were declared as. */
	private readonly dims = new Map<string, string>();
	readonly shadowNames = new Map<string, string>();
	readonly qualifiedGlobals = new Set<string>();

	constructor(
		readonly module: ModuleContext,
		readonly kind: ProcedureKind,
		/** The VBA procedure name (what `F = x` assigns in a Function). */
		readonly name: string,
	) {
		this.names = new NameAllocator([name], module.names);
	}

	/** `Sub`, `Function` or `Property`, as `Exit` and `End` write it. */
	get exitKeyword(): string {
		return this.kind.startsWith('Property') ? 'Property' : this.kind;
	}

	/** Whether the procedure returns a value. */
	get returnsValue(): boolean {
		return this.kind === 'Function' || this.kind === 'Property Get';
	}

	/** The fields of the instance that are written by their name alone here: no local may have it. */
	readonly ownFields = new Set<string>();

	/** A new loop (or `Select Case`) frame. */
	loop(kind: LoopKind, label: string | null): LoopFrame {
		return new LoopFrame(kind, label, this.names);
	}

	/** A variable in scope: a local, else a module variable or field. */
	lookup(name: string): VarInfo | undefined {
		const key = lower(name);
		const local = this.locals.get(key);
		// TypeScript uses the exact spelling to resolve a local shadow of an import.
		if (
			this.module.handwritten &&
			(this.module.imported.has(name) || this.module.namespaces.has(name))
		) {
			return local && this.localSpellings.get(local) === name ? local : undefined;
		}
		const found = local ?? this.module.globals.get(key);
		// `const color = Color.Red`: another name in TypeScript, and the same one in VBA.
		const { enums, constantEnums } = this.module.program;
		// (`JSON.parse(json)`: the variable does not hide the library.)
		const isOther =
			this.module.handwritten && (GLOBAL.test(name) || enums.has(key) || constantEnums.has(key));
		return found && isOther && !this.spelled(found, name) ? undefined : found;
	}

	/** Whether a variable has a name in VBA, where upper and lower case are the same. */
	hides(name: string): boolean {
		return this.locals.has(lower(name)) || this.module.globals.has(lower(name));
	}

	/** Whether TypeScript means the variable `v` by `name`, and not a type that only differs in case. */
	spelled(v: VarInfo, name: string): boolean {
		return (this.localSpellings.get(v) ?? v.vbaName) === name;
	}

	/** Runs `body` in a block scope: declarations in it are forgotten when it ends. */
	scoped<T>(body: () => T): T {
		this.scopes.push(new Map());
		try {
			return body();
		} finally {
			const frame = this.scopes.pop() as Map<string, VarInfo | undefined>;
			for (const [k, v] of frame) {
				if (v) this.locals.set(k, v);
				else this.locals.delete(k);
			}
		}
	}

	/** Binds a TypeScript name in the current scope without the checks of `declare`. */
	bind(tsName: string, info: VarInfo): void {
		const key = lower(tsName);
		const frame = this.scopes.at(-1);
		if (frame && !frame.has(key)) frame.set(key, this.locals.get(key));
		this.localSpellings.set(info, tsName);
		this.locals.set(key, info);
	}

	/**
	 * The VBA name a local declared as `tsName` with type `asType` gets, and whether it needs a
	 * `Dim`: VBA declares a name once per procedure, so a second TypeScript declaration of the
	 * same name and type (in another block) reuses it, and one of another type gets a new name.
	 */
	dimName(tsName: string, asType: string): { name: string; dim: boolean } {
		const base = vbaIdentifier(tsName);
		const prior = this.dims.get(lower(base));
		// A local cannot take the procedure's own name (`let total` in `Total`): VBA has one.
		// (Nor that of a field that was read before: `Dim` counts for the whole procedure.)
		const isField = this.ownFields.has(lower(base));
		if (prior === undefined && (isField || lower(base) === lower(this.name))) {
			const fresh = this.names.fresh(/^[A-Za-z]\w*$/.test(base) ? `${base}Value` : 'v');
			this.dims.set(lower(fresh), asType);
			return { name: fresh, dim: true };
		}
		if (prior === undefined) {
			this.dims.set(lower(base), asType);
			this.names.reserve(base);
			return { name: base, dim: true };
		}
		if (prior === asType) return { name: base, dim: false };
		const fresh = this.names.fresh(/^[A-Za-z]\w*$/.test(base) ? base : 'v');
		this.dims.set(lower(fresh), asType);
		return { name: fresh, dim: true };
	}

	/**
	 * The VBA name of a local the TypeScript declares: a new name when it shadows a variable in
	 * scope (VBA has no block scope), else `dimName`.
	 */
	localName(tsName: string, asType: string): { name: string; dim: boolean } {
		const shadowed = this.locals.get(lower(tsName));
		// Only the same TypeScript name shadows; `Y` beside `y` is one VBA name, which declare reports.
		const same = shadowed && (this.vbaNames.get(lower(shadowed.vbaName)) ?? tsName) === tsName;
		if (same) {
			const base = vbaIdentifier(tsName);
			const name = this.names.fresh(/^[A-Za-z]\w*$/.test(base) ? base : 'v');
			this.dims.set(lower(name), asType);
			return { name, dim: true };
		}
		return this.dimName(this.shadowNames.get(tsName) ?? tsName, asType);
	}

	/** Remembers the names of the procedure; the function given back forgets those made since. */
	mark(): () => void {
		const names = this.names.mark();
		const dims = [...this.dims];
		const vbaNames = [...this.vbaNames];
		return () => {
			names();
			this.dims.clear();
			for (const [name, as] of dims) this.dims.set(name, as);
			this.vbaNames.clear();
			for (const [vba, ts] of vbaNames) this.vbaNames.set(vba, ts);
		};
	}

	/** A temporary variable: a fresh name, declared by the caller (as `asType`, when given). */
	temp(base: string, asType = ''): string {
		const name = this.names.fresh(base);
		this.dims.set(lower(name), asType);
		return name;
	}

	/** Whether a VBA name is a variable or a parameter of the procedure, in scope or not. */
	isTaken(vbaName: string): boolean {
		return this.isLocal(vbaName) || this.vbaNames.has(lower(vbaName));
	}

	/** Whether a VBA name is a variable declared here. */
	isLocal(vbaName: string): boolean {
		return this.dims.has(lower(vbaName));
	}

	/** The type a local was declared with (`Long`, `Variant`, `Long()`), when known. */
	declaredAs(vbaName: string): string | undefined {
		return this.dims.get(lower(vbaName)) || undefined;
	}

	/** The TypeScript name each VBA name declared here came from, by lower-case VBA name. */
	private readonly vbaNames = new Map<string, string>();

	/**
	 * Declares a variable. With the declaring node, reports a TypeScript name the translator does
	 * not write for any VBA name (`$$x`, `_tmp`), a VBA name it cannot hold, and two TypeScript
	 * names that are one VBA name (`x` and `$$x`, `a` and `A`), which VBA would read as one variable.
	 */
	declare(tsName: string, info: VarInfo, node?: Located): void {
		this.bind(tsName, info);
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
