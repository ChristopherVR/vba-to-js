// Places `await` in a translated module. The module was written as synchronous code, with notes of
// what each expression came from (`tags.ts`); this pass rewrites it so that everything that may
// wait is awaited where VBA evaluates it, and says to the plan who waits and who calls whom.
// Helper calls are in `helper-calls.ts`; a project is passed over until the plan is settled.
import type { BoundModule } from 'vba-interpreter/semantic';
import { ASSIGN_MEMBER, asyncName, NEW_OBJECT, OWN_CELL, PUT_REF, READY } from '../../bridge/async';
import { tsName } from '../../bridge/identifiers';
import { call, str, type ClassMember, type Expr, type Stmt } from '../../ts/ast';
import type { ModuleContext } from '../context';
import { HelperCalls } from './helper-calls';
import { helperCallee, Natures } from './nature';
import type { Unit, WaitPlan } from './plan';
import type { WaitTags } from './tags';

type Arrow = Extract<Expr, { kind: 'arrow' }>;
type Call = Extract<Expr, { kind: 'call' }>;

/** The procedure whose code is rewritten. */
interface Scope {
	readonly unit: Unit;
	/** Functions nested in the procedure (GoSub targets, a Resume Next handler), by name. */
	readonly nested: Map<string, Unit>;
	/** The `machineState()` of a resumable procedure whose For Each may wait. */
	readonly cursors: ReadonlySet<string>;
}

export class AwaitPass {
	readonly natures: Natures;
	private readonly helpers: HelperCalls;
	private scope: Scope | undefined;
	/** What a field or a module variable starts with, which belongs to no procedure. */
	private readonly start: Unit = {};
	/** Whether the function being written awaits something. */
	private awaited = false;

	constructor(
		readonly ctx: ModuleContext,
		readonly tags: WaitTags,
		readonly plan: WaitPlan,
		/** Names (lower case) of properties written as methods. */
		private readonly methods: ReadonlySet<string>,
	) {
		this.natures = new Natures(tags, ctx.imports);
		this.helpers = new HelperCalls(this);
	}

	module(body: readonly Stmt[]): Stmt[] {
		return body.map((s): Stmt => {
			switch (s.kind) {
				case 'function': {
					const proc = this.tags.bodies.get(s.body);
					return proc ? { ...s, ...this.procedure(proc, s) } : { ...s, body: this.record(s.body) };
				}
				case 'class':
					return { ...s, members: s.members.map((m) => this.member(m)) };
				case 'var':
					return s.init ? { ...s, init: this.initial(s.init) } : s;
				default:
					return s;
			}
		});
	}

	private member(m: ClassMember): ClassMember {
		if (m.kind === 'field') return m.init ? { ...m, init: this.initial(m.init) } : m;
		if (m.kind === 'blank' || m.kind === 'comment') return m;
		const proc = this.tags.bodies.get(m.body) ?? (this.tags.wrappers.has(m.body) ? m.body : null);
		if (!proc) return m;
		const out = { ...m, ...this.procedure(proc, m) };
		// A constructor cannot wait: `vbNew` calls the initialization once the object exists.
		return m.kind === 'constructor' && out.async
			? { ...out, kind: 'method', name: 'Class_Initialize' }
			: out;
	}

	/** A field or a module variable starts without waiting; only what it holds may wait later. */
	private initial(e: Expr): Expr {
		this.scope = { unit: this.start, nested: new Map(), cursors: new Set() };
		if (e.kind === 'new' || (e.kind === 'call' && this.isHelper(e, 'autoNew'))) return this.expr(e);
		const made = ['newObjectArray', 'autoFields', 'countedRecord'].some((h) => this.isHelper(e, h));
		return made ? this.expr(e) : e;
	}

	/** `newRow()` makes a record, whose fields declared As New are initialized when read. */
	private record(body: readonly Stmt[]): Stmt[] {
		return body.map((s) =>
			s.kind === 'return' && s.value ? { ...s, value: this.initial(s.value) } : s,
		);
	}

	private isHelper(e: Expr, name: string): boolean {
		return e.kind === 'call' && helperCallee(e.callee, this.ctx.imports)?.name === name;
	}

	private procedure(
		proc: Unit,
		s: { readonly body: readonly Stmt[]; readonly returnType?: string | undefined },
	) {
		this.scope = {
			unit: proc,
			nested: new Map(),
			cursors: this.helpers.waitingCursors(proc, s.body),
		};
		const body = this.body(s.body);
		if (!this.plan.has(proc)) return { body, returnType: s.returnType };
		return { body, async: true, returnType: `Promise<${s.returnType ?? 'void'}>` };
	}

	get unit(): Unit {
		return (this.scope as Scope).unit;
	}

	isWaitingCursor(name: string): boolean {
		return this.scope?.cursors.has(name) ?? false;
	}

	nested(name: string): Unit | undefined {
		return this.scope?.nested.get(name);
	}

	/** `await e`, noted for the procedure and the function it stands in. */
	wait(e: Expr): Expr {
		this.awaited = true;
		this.plan.waits(this.unit);
		return { kind: 'await', operand: e };
	}

	/** `await e` when what it calls waits. */
	waitIf(waits: boolean, e: Expr): Expr {
		if (!waits) return e;
		this.awaited = true;
		return { kind: 'await', operand: e };
	}

	helper(name: string): Expr {
		return this.ctx.imports.helper(name);
	}

	/** Whether creating an object of `module` waits, noted for this procedure. */
	creates(module: BoundModule): boolean {
		return this.plan.creates(this.unit, module);
	}

	/** The class of the project a `new` names. */
	classOf(callee: Expr): BoundModule | undefined {
		if (callee.kind === 'id' && this.ctx.imports.helperOf(callee.name)) return undefined;
		const name = callee.kind === 'id' || callee.kind === 'member' ? callee.name : '';
		return this.ctx.bound.modules.find(
			(m) => m.perInstance && (m.name === name || tsName(m.name) === name),
		);
	}

	exprs(list: readonly Expr[]): Expr[] {
		return list.map((e) => this.expr(e));
	}

	expr(e: Expr): Expr {
		switch (e.kind) {
			case 'id':
			case 'lit':
			case 'str':
				return this.cell(e);
			case 'spread':
			case 'unary':
			case 'postfix':
			case 'as':
			case 'await':
				return { ...e, operand: this.expr(e.operand) };
			case 'binary':
				return { ...e, left: this.expr(e.left), right: this.expr(e.right) };
			case 'cond':
				return { ...e, test: this.expr(e.test), then: this.expr(e.then), else: this.expr(e.else) };
			case 'array':
				return { ...e, items: this.exprs(e.items) };
			case 'object':
				return { ...e, entries: e.entries.map((x) => ({ ...x, value: this.expr(x.value) })) };
			case 'template':
				return { ...e, parts: e.parts.map((p) => (typeof p === 'string' ? p : this.expr(p))) };
			case 'index': {
				const out = this.place(e);
				const created = this.tags.creates.get(e);
				return created && this.creates(created) ? this.ready(out) : out;
			}
			case 'arrow':
				return this.arrow(e).expr;
			case 'new':
				return this.creation(e);
			case 'assign':
				return this.assignment(e);
			case 'member':
				return this.read(e);
			case 'call':
				return this.called(e);
		}
	}

	private cell(e: Expr): Expr {
		const module = this.tags.cells.get(e);
		if (!module || !this.creates(module)) return e;
		return this.wait(call(this.helper(OWN_CELL), [e]));
	}

	/** A function argument, and whether it waits: `async` unless all it does is one call. */
	arrow(e: Arrow): { readonly expr: Arrow; readonly waits: boolean } {
		const outer = this.awaited;
		this.awaited = false;
		const body = Array.isArray(e.body)
			? this.body(e.body as readonly Stmt[])
			: this.expr(e.body as Expr);
		const waits = this.awaited;
		this.awaited = outer;
		if (!waits) return { expr: { ...e, body }, waits };
		if (!Array.isArray(body) && (body as Expr).kind === 'await') {
			const { operand } = body as Extract<Expr, { kind: 'await' }>;
			if (!containsAwait(operand)) return { expr: { ...e, body: operand }, waits };
		}
		return { expr: { ...e, body, async: true }, waits };
	}

	private creation(e: Extract<Expr, { kind: 'new' }>): Expr {
		if (e.callee.kind === 'id' && this.ctx.imports.helperOf(e.callee.name) === 'VbEvent')
			return { ...e, callee: this.helper(asyncName('VbEvent')) };
		const module = this.classOf(e.callee);
		if (!module || !this.creates(module)) return { ...e, args: this.exprs(e.args) };
		return this.waitIf(true, call(this.helper(NEW_OBJECT), this.made(e.callee, module)));
	}

	/** The class of a new object, and what initializes it when that is no Class_Initialize. */
	made(callee: Expr, module: BoundModule): Expr[] {
		return module.kind === 'form' ? [callee, this.helper(asyncName('Load'))] : [callee];
	}

	/** The object of an element or a field declared As New, initialized the first time. */
	private ready(place: Expr): Expr {
		return this.waitIf(true, call(this.helper(READY), [place]));
	}

	private read(e: Extract<Expr, { kind: 'member' }>): Expr {
		const out: Expr = { ...e, object: this.expr(e.object) };
		const created = this.tags.creates.get(e);
		if (created && this.tags.parts.has(e)) return this.creates(created) ? this.ready(out) : out;
		if (created) return this.waitIf(this.creates(created), out);
		if (this.tags.hostCells.has(e)) return this.wait(out);
		const proc = this.tags.calls.get(e);
		if (proc) return this.waitIf(this.plan.calls(this.unit, proc), out);
		if (!this.isLate(e)) return out;
		this.plan.reaches(this.unit, e.name);
		if (this.methods.has(e.name.toLowerCase()))
			return this.wait(call(this.helper(asyncName('vbMember')), [out.object, str(e.name)]));
		return this.wait(out);
	}

	/** Members of the helpers' own objects (`Err.Number`) never wait. */
	isLate(e: Expr): boolean {
		if (!this.tags.late.has(e)) return false;
		const target = e.kind === 'call' ? e.callee : e;
		return !(target.kind === 'member' && helperCallee(target.object, this.ctx.imports));
	}

	/** The place an assignment stores into, whose own value is not read. */
	private place(e: Expr): Expr {
		if (e.kind === 'member') return { ...e, object: this.expr(e.object) };
		if (e.kind === 'index') return { ...e, object: this.expr(e.object), index: this.expr(e.index) };
		return e.kind === 'postfix' ? { ...e, operand: this.place(e.operand) } : this.expr(e);
	}

	/** Whether a store may be a Let to an object's default member that waits. */
	puts(e: Expr): boolean {
		return (this.tags.puts.get(e) ?? []).map((p) => this.plan.calls(this.unit, p)).includes(true);
	}

	private assignment(e: Extract<Expr, { kind: 'assign' }>): Expr {
		const { target } = e;
		const cell = this.tags.hostCells.has(target);
		if (target.kind === 'member' && e.op === '=' && (cell || this.isLate(target))) {
			if (!cell) this.plan.reaches(this.unit, target.name);
			return this.wait(
				call(this.helper(ASSIGN_MEMBER), [
					this.expr(target.object),
					str(target.name),
					this.expr(e.value),
					...(this.tags.sets.has(e) ? [str('set')] : []),
				]),
			);
		}
		// `x.value = v` where `x` can be an object variable whose default member waits.
		if (target.kind === 'member' && this.puts(e))
			return this.wait(call(this.helper(PUT_REF), [target.object, this.expr(e.value)]));
		const out: Expr = { ...e, target: this.place(target), value: this.expr(e.value) };
		const proc = this.tags.calls.get(e);
		return proc ? this.waitIf(this.plan.calls(this.unit, proc), out) : out;
	}

	private called(e: Call): Expr {
		const module = this.tags.cells.get(e);
		const out = this.invoked(e);
		return module && this.creates(module) ? this.wait(call(this.helper(OWN_CELL), [out])) : out;
	}

	private invoked(e: Call): Expr {
		if (this.tags.raises.has(e)) {
			const event = e.callee.kind === 'member' ? e.callee.object : e.callee;
			this.plan.reaches(this.unit, `event:${event.kind === 'member' ? event.name : ''}`);
			return this.wait({ ...e, args: this.exprs(e.args) });
		}
		const proc = this.tags.calls.get(e);
		if (proc) return this.waitIf(this.plan.calls(this.unit, proc), this.apply(e));
		if (this.isLate(e) || (e.callee.kind === 'member' && this.isLate(e.callee))) {
			if (e.callee.kind === 'member') this.plan.reaches(this.unit, e.callee.name);
			return this.wait(this.apply(e));
		}
		if (e.callee.kind === 'id') {
			const nested = this.nested(e.callee.name);
			if (nested) return this.waitIf(this.plan.calls(this.unit, nested), e);
		}
		const helper = helperCallee(e.callee, this.ctx.imports);
		if (helper) return this.helpers.call(e, helper);
		const own = this.helpers.machine(e);
		if (own) return own;
		const out = this.apply(e);
		// A call of what a waiting call gave: `host.Range('A1')(2)`.
		const callee = out.kind === 'call' ? out.callee : out;
		return callee.kind === 'await' && !this.tags.creates.has(e.callee) ? this.wait(out) : out;
	}

	private apply(e: Call): Expr {
		return { ...e, callee: this.place(e.callee), args: this.exprs(e.args) };
	}

	private body(list: readonly Stmt[]): Stmt[] {
		for (const s of list) if (s.kind === 'function') (this.scope as Scope).nested.set(s.name, s);
		return list.map((s) => this.statement(s));
	}

	private nestedFunction(s: Extract<Stmt, { kind: 'function' }>): Stmt {
		const outer = this.scope as Scope;
		this.scope = { ...outer, unit: s };
		const body = this.body(s.body);
		this.scope = outer;
		return this.plan.has(s)
			? { ...s, body, async: true, returnType: 'Promise<void>' }
			: { ...s, body };
	}

	private statement(s: Stmt): Stmt {
		switch (s.kind) {
			case 'expr':
				return { ...s, expr: this.expr(s.expr) };
			case 'var':
				return s.init
					? { ...s, init: this.helpers.constant(s.name, s.init) ?? this.expr(s.init) }
					: s;
			case 'if':
				return this.ifStatement(s);
			case 'for':
				return {
					...s,
					init: s.init && this.expr(s.init),
					test: s.test && this.expr(s.test),
					update: s.update && this.expr(s.update),
					body: this.body(s.body),
				};
			case 'forOf': {
				const each = this.helpers.each(s.right);
				return { ...s, right: each ?? this.expr(s.right), await: !!each, body: this.body(s.body) };
			}
			case 'while':
			case 'doWhile':
				return { ...s, test: this.expr(s.test), body: this.body(s.body) };
			case 'switch':
				return {
					...s,
					subject: this.expr(s.subject),
					cases: s.cases.map((c) => ({ tests: this.exprs(c.tests), body: this.body(c.body) })),
				};
			case 'return':
				return s.value ? { ...s, value: this.expr(s.value) } : s;
			case 'throw':
				return { ...s, value: this.expr(s.value) };
			case 'try':
				return {
					...s,
					block: this.body(s.block),
					handler: s.handler && this.body(s.handler),
					finalizer: s.finalizer && this.body(s.finalizer),
				};
			case 'block':
				return { ...s, body: this.body(s.body) };
			case 'labeled':
				return { ...s, body: this.statement(s.body) };
			case 'function':
				return this.nestedFunction(s);
			default:
				return s;
		}
	}

	private ifStatement(s: Extract<Stmt, { kind: 'if' }>): Extract<Stmt, { kind: 'if' }> {
		const other = s.else;
		return {
			...s,
			test: this.expr(s.test),
			then: this.body(s.then),
			else: Array.isArray(other)
				? this.body(other as readonly Stmt[])
				: other && this.ifStatement(other as Extract<Stmt, { kind: 'if' }>),
		};
	}

	/** Runs `write` as the code of a nested function `name`; whether it waits. */
	within(name: string, unit: Unit, write: () => Expr): Expr {
		const outer = this.scope as Scope;
		outer.nested.set(name, unit);
		this.scope = { ...outer, unit };
		const out = write();
		this.scope = outer;
		return out;
	}
}

/** Whether an expression awaits something itself (not in a function it makes). */
function containsAwait(e: unknown): boolean {
	if (typeof e !== 'object' || e === null) return false;
	const { kind } = e as { kind?: unknown };
	if (kind === 'await') return true;
	return kind !== 'arrow' && Object.values(e).some(containsAwait);
}
