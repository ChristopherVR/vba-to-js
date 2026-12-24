// The compiler core's entry: lowers a bound program to one JavaScript program (IR). It gives
// every module-level entity an identifier, emits constants and user-defined types in dependency
// order, then each module's classes, procedures and registrations, and finally the module-state
// initialiser. A construct it cannot lower becomes a compile diagnostic of its module.
import { refusedValues } from '../../order/refused-values';
import { forEachChild } from 'vba-interpreter/lang';
import type {
	BoundModule,
	BoundProgram,
	ConstSymbol,
	EnumMemberSymbol,
	UdtSymbol,
} from 'vba-interpreter/semantic';
import { array, arrow, bin, constStmt, exprStmt, lit, rt, rtCall } from '../ir/build';
import type { JsExpr, JsId, JsProgram, JsStmt } from '../ir/nodes';
import { checkedClass } from './checked-class';
import { ProcContext, ProgramContext, type LineEntry, type LowerOptions } from './context';
import { locate, LowerError, spanOfConst } from './errors';
import type { DebugTable } from '../abi/debug-table';
import { WatchLowerer } from './watch';
import { GUARD } from './internal';
import { InitialValues } from './init';
import { overflows } from './enum-members';
import { Lowering } from './lowering';
import { createObject } from './expr/objects';
import { ModuleCompiler, type ProgramSections } from './module';
import { reprOf, storageVtOf } from './repr';

type AnyNode = Parameters<typeof forEachChild>[0];
type ConstLike = ConstSymbol | EnumMemberSymbol;

export interface LowerDiagnostic {
	readonly module: string;
	readonly message: string;
	readonly span: LowerError['span'];
}

export interface LoweredProgram {
	readonly program: JsProgram;
	readonly lines: readonly LineEntry[];
	readonly diagnostics: readonly LowerDiagnostic[];
	/** Object references are counted (see `ProgramAnalysis`). */
	readonly lifetimes: boolean;
	/** What a debugger needs, when the program was compiled with one. */
	readonly debug: { readonly table: DebugTable; readonly watches: WatchLowerer } | null;
}

export class Compiler {
	constructor(private readonly options: LowerOptions) {}

	compile(bound: BoundProgram): LoweredProgram {
		const program = new ProgramContext(bound, this.options);
		const modules = new ModuleCompiler(program);
		const diagnostics: LowerDiagnostic[] = [];
		const out = emptySections();
		for (const m of bound.modules) modules.declare(m);
		const guard = (m: BoundModule, fn: () => void): void => {
			try {
				fn();
			} catch (e) {
				if (!(e instanceof LowerError)) throw e;
				diagnostics.push({ module: m.name, message: e.message, span: e.span });
			}
		};
		const ordered = new ConstOrder(bound).order();
		for (const [c, m] of ordered) {
			if (c.kind === 'const' && c.procedure !== null)
				program.consts.set(c, program.names.mint('const', c.name, m.name));
			guard(m, () => locate(spanOfConst(c), () => out.consts.push(this.constant(program, m, c))));
		}
		for (const [u, m] of new UdtOrder(bound).order())
			guard(m, () => locate(u.declaration.span, () => out.types.push(this.udt(program, m, u))));
		diagnostics.push(...refusedValues(bound));
		// A module with compile errors (the binder's or the lowering's) is emitted as stubs that
		// raise its error, so the rest of the program still runs.
		const broken = new Set(diagnostics.map((d) => d.module));
		for (const d of bound.diagnostics) if (d.severity === 'error') broken.add(d.module);
		for (const m of bound.modules) {
			if (!broken.has(m.name)) {
				const own = emptySections();
				try {
					modules.emit(m, own);
					mergeSections(out, own);
					continue;
				} catch (e) {
					if (!(e instanceof LowerError)) throw e;
					diagnostics.push({ module: m.name, message: e.message, span: e.span });
				}
			}
			modules.emitBroken(m, out);
		}
		const body: JsStmt[] = [
			constStmt(GUARD, rt('guard')),
			...out.consts,
			...out.types,
			...out.variables,
			...out.classes,
			...out.functions,
			...out.registrations,
			exprStmt(rtCall('defInit', arrow([], out.init))),
		];
		const debug = this.debug(program, body);
		const { lines, lifetimes } = program;
		return { program: { body }, lines, diagnostics, lifetimes, debug };
	}

	/** Gives the debugger the program's own names (`$.dbgDef`), which watches refer to. */
	private debug(program: ProgramContext, body: JsStmt[]): LoweredProgram['debug'] {
		if (!program.debug) return null;
		const variables = [...program.moduleVars];
		const stored = new Set(variables.map(([, id]) => id.name));
		const values = body
			.flatMap((s) => (s.k === 'let' ? [s.id] : s.k === 'function' ? [s.fn.id] : []))
			.filter((id) => id !== GUARD && !stored.has(id.name));
		const refs = variables.map(([v]) => {
			const m = program.bound.module(v.module) as BoundModule;
			return new Lowering(new ProcContext(program, m, null)).places.slot(v).ref();
		});
		body.push(exprStmt(rtCall('dbgDef', arrow([], array(values)), arrow([], array(refs)))));
		const watches = new WatchLowerer(
			program,
			program.debug.scopes,
			values,
			variables.map(([, id]) => id),
		);
		return { table: program.debug.table(program.bound, program.fields), watches };
	}

	private constant(
		program: ProgramContext,
		m: BoundModule,
		c: ConstLike,
	): ReturnType<typeof constStmt> {
		const L = new Lowering(new ProcContext(program, m, null));
		const id = program.consts.get(c) as JsId;
		if (c.kind === 'enumMember') {
			let value: JsExpr;
			if (overflows(c)) value = lit(0);
			else if (c.value) value = L.raw(c.value, 3);
			else if (c.previous)
				value = rtCall('ckLng', bin('+', program.consts.get(c.previous) as JsId, lit(1)));
			else value = lit(0);
			program.constReprs.set(c, { kind: 'raw', vt: 3 });
			return constStmt(id, value);
		}
		const value = L.expr(c.value);
		const repr = c.type ? reprOf(c.type) : value.repr;
		program.constReprs.set(c, repr);
		return constStmt(id, c.type ? L.coerce.toRepr(value, repr) : value.expr);
	}

	private udt(program: ProgramContext, m: BoundModule, u: UdtSymbol): ReturnType<typeof constStmt> {
		const L = new Lowering(new ProcContext(program, m, null));
		const init = new InitialValues(L);
		const flat: JsExpr[] = [];
		const elements: JsExpr[] = [];
		for (const f of u.fields) {
			const element = f.type.kind === 'array' ? f.type.element : f.type;
			const isArray = f.bounds !== null || f.type.kind === 'array';
			const nested = element.kind === 'udt' ? (program.udts.get(element.udt) as JsId) : lit(null);
			let detail = lit(checkedClass(element));
			if (isArray) detail = init.bounds(f.bounds);
			else if (element.kind === 'scalar' && element.fixedLength)
				detail = L.raw(element.fixedLength, 3);
			let factory: JsExpr = lit(null);
			if (isArray) factory = arrow([], init.array(element, f.bounds));
			else if (f.isNew && element.kind === 'object')
				factory = arrow([], createObject(program, element));
			elements.push(lit(isArray ? storageVtOf(element) : null));
			flat.push(lit(f.name), lit(isArray ? 8192 : storageVtOf(element)), detail, nested, factory);
		}
		return constStmt(
			program.udts.get(u) as JsId,
			rtCall(
				'udt',
				lit(u.name),
				array(flat),
				...(program.lifetimes && u.fields.length > 0 ? [array(elements)] : []),
			),
		);
	}
}

/** Constants and enum members of the whole program, each after the ones its value uses. */
class ConstOrder {
	private readonly done = new Set<ConstLike>();
	private readonly out: [ConstLike, BoundModule][] = [];
	private readonly owner = new Map<ConstLike, BoundModule>();

	constructor(private readonly bound: BoundProgram) {
		for (const m of bound.modules) {
			for (const c of m.consts) this.owner.set(c, m);
			// Only procedure constants needed to size a Static are required
			// before any call. Leave unrelated initializers in their own frames.
			for (const proc of m.procedures) {
				for (const slot of proc.statics) {
					const length = slot.declaration?.asClause?.fixedLength;
					const b = length && bound.binding(length);
					if (b?.kind === 'const' && b.symbol.procedure !== null) this.owner.set(b.symbol, m);
				}
			}
			for (const e of m.enums) for (const member of e.members) this.owner.set(member, m);
		}
	}

	order(): [ConstLike, BoundModule][] {
		for (const c of this.owner.keys()) this.visit(c, 0);
		return this.out;
	}

	private visit(c: ConstLike, depth: number): void {
		if (this.done.has(c)) return;
		this.done.add(c);
		if (depth > 1000)
			throw new LowerError(`Constant ${c.name} is nested too deeply`, spanOfConst(c));
		const owner = this.owner.get(c) as BoundModule;
		for (const dep of this.dependencies(c)) {
			if (dep.kind === 'const' && dep.procedure !== null) this.owner.set(dep, owner);
			if (this.owner.has(dep)) this.visit(dep, depth + 1);
		}
		this.out.push([c, owner]);
	}

	private dependencies(c: ConstLike): ConstLike[] {
		if (c.kind === 'enumMember' && !c.value) return c.previous ? [c.previous] : [];
		const deps: ConstLike[] = [];
		const stack: AnyNode[] = [c.value as AnyNode];
		while (stack.length > 0) {
			const node = stack.pop() as AnyNode;
			const b = this.bound.binding(node as never);
			if (b?.kind === 'const' || b?.kind === 'enumMember') deps.push(b.symbol);
			forEachChild(node, (child) => stack.push(child));
		}
		return deps;
	}
}

/** User-defined types, each after the types its fields hold. */
class UdtOrder {
	private readonly done = new Set<UdtSymbol>();
	private readonly out: [UdtSymbol, BoundModule][] = [];
	private readonly owner = new Map<UdtSymbol, BoundModule>();

	constructor(bound: BoundProgram) {
		for (const m of bound.modules) for (const u of m.udts) this.owner.set(u, m);
	}

	order(): [UdtSymbol, BoundModule][] {
		for (const u of this.owner.keys()) this.visit(u, 0);
		return this.out;
	}

	private visit(u: UdtSymbol, depth: number): void {
		if (this.done.has(u)) return;
		this.done.add(u);
		if (depth > 1000)
			throw new LowerError(`Type ${u.name} is nested too deeply`, u.declaration.span);
		for (const f of u.fields) {
			const t = f.type.kind === 'array' ? f.type.element : f.type;
			if (t.kind === 'udt') this.visit(t.udt, depth + 1);
		}
		this.out.push([u, this.owner.get(u) as BoundModule]);
	}
}

function emptySections(): ProgramSections {
	return {
		types: [],
		consts: [],
		variables: [],
		classes: [],
		functions: [],
		registrations: [],
		init: [],
	};
}

function mergeSections(into: ProgramSections, from: ProgramSections): void {
	for (const key of Object.keys(into) as (keyof ProgramSections)[]) {
		(into[key] as unknown[]).push(...(from[key] as unknown[]));
	}
}
