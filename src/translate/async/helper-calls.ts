// The helper calls of an asynchronous translation: which take their awaited form (`MsgBoxAsync`),
// and which stay as they are with the default members of their arguments read before them
// (`vbAdd(...(await readValues(a, b)))`), by the lists of `bridge/async.ts`.
import { OPERATOR_OF_HELPER } from '../../bridge/names';
import {
	asyncName,
	INSPECT_VALUE,
	INSPECTS,
	KEEPS_OBJECTS,
	NEW_LATER,
	READ_ITEMS,
	READ_OPERAND,
	READ_VALUE,
	READ_VALUES,
	READ_VALUES_AT,
	READS_ITEMS,
	readsArgument,
	WAITING_ACCESS,
	WAITING_CALLBACK,
	WAITING_FORMS,
	WAITING_LIBRARY,
	WAITING_LIFETIME,
} from '../../bridge/async';
import { LET_VARIANT } from '../../bridge/names';
import { call, lit, str, type Expr, type Stmt } from '../../ts/ast';
import { helperCallee, type HelperCallee } from './nature';
import type { Unit } from './plan';
import type { AwaitPass } from './pass';

type Call = Extract<Expr, { kind: 'call' }>;

/** The arguments of a file statement that are values (the others are places and layouts). */
const FILE_VALUES: Readonly<Record<string, (i: number) => boolean>> = {
	Open: (i) => i === 0 || i > 3,
	Write: (i) => i !== 1,
	LineInput: (i) => i === 0,
	Input: (i) => i === 0,
	Get: (i) => i < 2,
	Put: (i) => i < 3,
	Lock: (i) => i === 0,
	Unlock: (i) => i === 0,
};

export class HelperCalls {
	constructor(private readonly pass: AwaitPass) {}

	private get imports() {
		return this.pass.ctx.imports;
	}

	/** Rewrites a call of a helper, awaited or not. */
	call(e: Call, { owner, name }: HelperCallee): Expr {
		if (owner !== undefined) return this.method(e, owner, name);
		const first = e.args[0];
		if (WAITING_LIBRARY.has(name)) {
			if (name === 'CallByName') this.pass.plan.reaches(this.pass.unit, '*');
			return this.twin(e, name);
		}
		if (WAITING_FORMS.has(name)) {
			const { plan, unit } = this.pass;
			if (name === 'Load') plan.formEvents(unit, 'initialize');
			else plan.formEvents(unit, 'queryclose', 'deactivate');
			return this.twin(e, name);
		}
		if (WAITING_ACCESS.has(name)) return this.access(e, name);
		if (WAITING_CALLBACK.has(name)) return this.callback(e, name);
		if (WAITING_LIFETIME.has(name)) {
			const waits = this.pass.plan.terminates(this.pass.unit);
			return this.pass.waitIf(waits, waits ? this.named(e, asyncName(name)) : this.plain(e));
		}
		switch (name) {
			// Written by the translator itself, for the subject of a Select Case.
			case READ_VALUE: {
				this.pass.plan.reaches(this.pass.unit, '');
				const [value] = this.pass.exprs(e.args);
				return this.pass.wait({
					...e,
					args: value?.kind === 'await' ? [value.operand] : value ? [value] : [],
				});
			}
			case 'autoNew': {
				if (first?.kind === 'arrow' && 'kind' in first.body && first.body.kind === 'call')
					return { ...e, args: [this.elements(first)] };
				const { expr, waits } = this.pass.arrow(first as Extract<Expr, { kind: 'arrow' }>);
				return { ...(waits ? this.named(e, asyncName(name)) : e), args: [expr] };
			}
			case 'vbStoreArray':
				return this.pass.puts(e) ? this.twin(e, name) : this.plain(e);
			case 'predeclared':
			case 'defaultForm': {
				const module = first && this.pass.classOf(first);
				const waits = !!module && this.pass.creates(module);
				return this.pass.waitIf(waits, waits ? this.named(e, asyncName(name)) : e);
			}
			case 'newObjectArray':
				return { ...e, args: [this.elements(first as Expr), ...this.pass.exprs(e.args.slice(1))] };
			case 'autoFields': {
				const [record, create] = e.args;
				if (!record || create?.kind !== 'object') return e;
				const entries = create.entries.map((f) => ({ ...f, value: this.elements(f.value) }));
				return { ...e, args: [...this.pass.exprs([record]), { ...create, entries }] };
			}
			// The functions given to these only name a place, or are never called.
			case 'refTo':
			case 'declaredLength':
				return e;
			default:
				return KEEPS_OBJECTS.has(name)
					? this.plain(e)
					: this.reading(e, name, (i) => readsArgument(name, i));
		}
	}

	private plain(e: Call): Expr {
		return { ...e, args: this.pass.exprs(e.args) };
	}

	/** The same call of another helper, its arguments rewritten. */
	private named(e: Call, helper: string): Call {
		return { ...e, callee: this.pass.helper(helper), args: this.pass.exprs(e.args) };
	}

	private twin(e: Call, name: string): Expr {
		return this.pass.wait(this.named(e, asyncName(name)));
	}

	/** The elements of an array declared As New exist at once and are initialized when read. */
	private elements(create: Expr): Expr {
		const body = create.kind === 'arrow' ? (create.body as Expr) : create;
		// An object of a library is made without waiting.
		if (body.kind === 'call')
			return { kind: 'arrow', params: [], body: this.named(body, 'newLibraryObject') };
		const module = body.kind === 'new' ? this.pass.classOf(body.callee) : undefined;
		if (body.kind !== 'new' || !module || !this.pass.creates(module)) return create;
		return {
			kind: 'arrow',
			params: [],
			body: call(this.pass.helper(NEW_LATER), this.pass.made(body.callee, module)),
		};
	}

	/** A late-bound access waits unless its object is known not to be one that can. */
	private access(e: Call, name: string): Expr {
		const { natures, plan, unit } = this.pass;
		const target = e.args[0];
		const coerces = name === 'asVariant' || name === 'basicValue';
		// An item of a Collection can be an object of the project, which takes the value.
		const items = name === 'vbStoreIndex' && this.pass.tags.lets.length > 0;
		const known = coerces || items;
		const quick = target && (known ? natures.plain(target) : natures.steady(target));
		const unread = name === 'vbStoreIndex' && this.letsObject(e);
		if (unread)
			e = {
				...e,
				args: e.args.map((a, i) =>
					i === 2 && a.kind === 'str' ? str(a.value.replace('let', 'object')) : a,
				),
			};
		if (quick && !unread && !(name === 'vbStoreIndex' && this.pass.tags.mayHoldObjects(target)))
			return /Index$/.test(name) && name !== 'vbStoreIndex'
				? this.reading(e, name, (i) => i > 0)
				: this.plain(e);
		const member = e.args[1];
		plan.reaches(
			unit,
			!coerces && member?.kind === 'str' && !/Index$/.test(name) ? member.value : '',
		);
		if (name === 'vbStoreIndex' && member?.kind === 'str') plan.reaches(unit, member.value);
		const out = this.named(e, asyncName(name));
		// The helper awaits the value it is given: `await asVariantAsync(host.Name)`.
		const [value, ...rest] = out.args;
		if (coerces && value?.kind === 'await' && rest.every(isLiteral))
			return this.pass.wait({ ...out, args: [value.operand, ...rest] });
		return this.pass.wait(out);
	}

	private helperName(e: Expr): string | undefined {
		return e.kind === 'call' ? helperCallee(e.callee, this.imports)?.name : undefined;
	}

	/** `list(i) = value` whose value can be an object that no default member was read of yet. */
	private letsObject({ args }: Call): boolean {
		const access = args[2];
		let value = args.at(-1);
		if (access?.kind !== 'str' || !access.value.startsWith('let') || !value) return false;
		if (value.kind === 'call' && this.helperName(value) === 'copyArray')
			value = value.args[0] ?? value;
		return !this.pass.natures.plain(value) && this.helperName(value) !== LET_VARIANT;
	}

	/** A helper given functions waits when one of them does. */
	private callback(e: Call, name: string): Expr {
		let waits = false;
		const args = e.args.map((a) => {
			const inner = a.kind === 'call' && a.args[1]?.kind === 'arrow' ? a.args[1] : a;
			if (inner.kind !== 'arrow') return this.pass.expr(a);
			const out = this.pass.arrow(inner);
			waits ||= out.waits;
			return a === inner ? out.expr : ({ ...a, args: [(a as Call).args[0], out.expr] } as Expr);
		});
		const callee = waits ? this.pass.helper(asyncName(name)) : e.callee;
		return this.pass.waitIf(waits, { ...e, callee, args });
	}

	private method(e: Call, owner: string, name: string): Expr {
		const callee = e.callee as Extract<Expr, { kind: 'member' }>;
		const on = (helper: string): Expr => ({ ...callee, object: this.pass.helper(helper) });
		switch (owner) {
			case 'VbaFiles': {
				if (name === 'Len' || name === 'LenB') return this.plain(e);
				const values = FILE_VALUES[name] ?? (() => true);
				const locks = name === 'Lock' || name === 'Unlock';
				const written = locks ? { ...e, args: e.args.slice(0, 1) } : e;
				const out = this.reading(written, name, values) as Call;
				const args = locks ? [...out.args, ...e.args.slice(1)] : out.args;
				return this.pass.wait({ ...out, callee: on(asyncName(owner)), args });
			}
			case 'Err':
				if (['resumeTest', 'resumeSubject', 'resumeItems', 'capture'].includes(name))
					return this.recovering(e, on);
				break;
			case 'Debug': {
				if (name !== 'Print') break;
				const keeps = e.args.at(-1);
				if (keeps?.kind === 'member' && keeps.name === 'Keep') this.pass.plan.keepsLines = true;
				const out = this.reading(e, name, () => true) as Call;
				return this.pass.plan.keepsLines ? { ...out, callee: on(asyncName(owner)) } : out;
			}
			default:
				break;
		}
		if (KEEPS_OBJECTS.has(name) && !INSPECTS.has(name)) return this.plain(e);
		return this.reading(e, name, (i) => readsArgument(name, i));
	}

	/** `Err.resumeTest(() => test, recover)`, `Err.resumeSubject` and `Err.capture(e, recover)`. */
	private recovering(e: Call, on: (helper: string) => Expr): Expr {
		let waits = false;
		const args = e.args.map((a) => {
			if (a.kind === 'arrow') {
				const out = this.pass.arrow(a);
				waits ||= out.waits;
				return out.expr;
			}
			const recover = a.kind === 'id' ? this.pass.nested(a.name) : undefined;
			if (recover && this.pass.plan.calls(this.pass.unit, recover)) waits = true;
			return a;
		});
		const callee = waits ? on(asyncName('Err')) : e.callee;
		return this.pass.waitIf(waits, { ...e, callee, args });
	}

	/**
	 * A constant a procedure starts with: `const flow = machineState()`, or
	 * `const recover = Err.nextHandler(() => { ... })`, whose function is a procedure of its own.
	 */
	constant(name: string, init: Expr): Expr | undefined {
		if (init.kind !== 'call') return undefined;
		if (this.pass.isWaitingCursor(name)) return this.named(init, asyncName('machineState'));
		if (init.args[0]?.kind !== 'arrow') return undefined;
		if (helperCallee(init.callee, this.imports)?.name !== 'nextHandler') return undefined;
		const arrow = init.args[0];
		return this.pass.within(name, arrow, () => ({
			...init,
			args: [this.pass.arrow(arrow).expr],
		}));
	}

	/** `for await (x of eachAsync(source))`, or undefined when the loop does not wait. */
	each(e: Expr): Expr | undefined {
		const name = e.kind === 'call' ? helperCallee(e.callee, this.imports)?.name : undefined;
		if (e.kind !== 'call' || (name !== 'each' && name !== 'eachOf')) return undefined;
		if (name === 'eachOf') {
			const items = e.args[0] && this.each(e.args[0]);
			return items && { ...this.named(e, asyncName('eachOf')), args: [items, ...e.args.slice(1)] };
		}
		if (e.args[0] && this.pass.natures.steady(e.args[0])) return undefined;
		this.pass.plan.reaches(this.pass.unit, '');
		const out = this.named(e, asyncName('each'));
		this.pass.wait(out);
		return out;
	}

	/** The `machineState()` constants of the body of `unit` that a For Each waiting for objects uses. */
	waitingCursors(unit: Unit, body: readonly Stmt[]): ReadonlySet<string> {
		const out = new Set<string>();
		const visit = (n: unknown): void => {
			if (typeof n !== 'object' || n === null) return;
			const e = n as Expr;
			if (e.kind === 'call' && e.callee.kind === 'member' && e.callee.name === 'openEach') {
				const { object } = e.callee;
				if (object.kind === 'id' && e.args[1] && !this.pass.natures.steady(e.args[1]))
					out.add(object.name);
			}
			// Starting such a loop again drops the objects the last run held.
			if (e.kind === 'call' && e.callee.kind === 'member' && e.callee.name === 'vacant') {
				const { object } = e.callee;
				if (object.kind === 'id' && this.pass.plan.terminates(unit)) out.add(object.name);
			}
			for (const child of Object.values(n)) visit(child);
		};
		visit(body);
		return out;
	}

	/** A step of a resumable procedure's loops: `flow.openEach(0, items)`, `flow.begin(...)`. */
	machine(e: Call): Expr | undefined {
		if (e.callee.kind !== 'member' || e.callee.object.kind !== 'id') return undefined;
		const { name, object } = e.callee;
		if (name === 'begin' && e.args[2]?.kind === 'str') return this.reading(e, name, (i) => i > 2);
		if (!this.pass.isWaitingCursor(object.name)) return undefined;
		return /^(openEach|fetch|closeEach|closeAll)$/.test(name)
			? this.pass.wait(this.plain(e))
			: undefined;
	}

	/**
	 * A helper that reads the default members of its arguments, read here first: all of them at once
	 * when the others could change meanwhile, else just the one.
	 */
	private reading(e: Call, name: string, reads: (i: number) => boolean): Expr {
		const { natures, plan, unit } = this.pass;
		// Reading follows a default member to the end, past the first one a Let to a Variant reads.
		// `asVariant` before an argument that runs code is where the default member is read.
		const early = new Set<number>();
		const mode = e.args.at(-1);
		const strict =
			mode?.kind === 'str' && ['typed', 'strict', 'object', 'value'].includes(mode.value);
		const takesVariants =
			!strict && (OPERATOR_OF_HELPER[name] !== undefined || name === 'vbNeg' || name === 'vbNot');
		const written = e.args;
		const sources = written.map((a, i) => (reads(i) ? this.unread(a) : a));
		sources.forEach((a, i) => {
			// An object without a value is error 91, a Variant that holds none error 13.
			const apart = takesVariants || !written.slice(i + 1).every((b) => this.settled(b));
			if (a !== written[i] && apart) early.add(i);
		});
		e = { ...e, args: sources };
		const args = sources.map((a, i) => {
			const value = this.pass.expr(a);
			if (!early.has(i)) return value;
			plan.reaches(unit, '');
			const source = value.kind === 'await' ? value.operand : value;
			return this.pass.wait(call(this.pass.helper(READ_VALUE), [source]));
		});
		const [only] = e.args;
		if (READS_ITEMS.has(name) && only && this.pass.tags.mayHoldObjects(only)) {
			plan.reaches(unit, '');
			args[0] = this.pass.wait(call(this.pass.helper(READ_ITEMS), [args[0] as Expr]));
		}
		if (e.args.length === 1 && only?.kind === 'spread') return this.spread(e, only, args, reads);
		const at = e.args.flatMap((a, i) =>
			reads(i) && !early.has(i) && !natures.plain(a) ? [i] : [],
		);
		const first = at[0];
		if (first === undefined) return { ...e, args };
		plan.reaches(unit, '');
		const reader = INSPECTS.has(name)
			? INSPECT_VALUE
			: takesVariants && sources[first] === written[first]
				? READ_OPERAND
				: READ_VALUE;
		if (at.length === 1 && e.args.slice(first + 1).every((a) => this.settled(a))) {
			const value = args[first] as Expr;
			// The reader awaits the value it is given: `await readValue(host.Count)`.
			const source = value.kind === 'await' ? value.operand : value;
			args[first] = this.pass.wait(call(this.pass.helper(reader), [source]));
			return { ...e, args };
		}
		const all = e.args.every((_, i) => reads(i));
		const positions: Expr = { kind: 'array', items: at.map((i) => lit(String(i))) };
		const read = all
			? call(this.pass.helper(READ_VALUES), args)
			: call(this.pass.helper(READ_VALUES_AT), [positions, ...args]);
		return { ...e, args: [{ kind: 'spread', operand: this.pass.wait(read) }] };
	}

	private unread(e: Expr): Expr {
		if (e.kind !== 'call' || helperCallee(e.callee, this.imports)?.name !== 'asVariant') return e;
		const [value] = e.args;
		return value && !this.pass.natures.plain(value) ? this.unread(value) : e;
	}

	/** Named arguments, which `boundArgs` puts in their places. */
	private spread(
		e: Call,
		only: Extract<Expr, { kind: 'spread' }>,
		args: Expr[],
		reads: (i: number) => boolean,
	): Expr {
		const bound = only.operand;
		const names = bound.kind === 'call' && bound.args[0]?.kind === 'array' ? bound.args[0] : null;
		const slots = bound.kind === 'call' ? bound.args.slice(1) : [];
		const plain = slots.every((slot) => {
			const arrow = slot.kind === 'call' ? slot.args[1] : slot;
			return arrow?.kind !== 'arrow' || this.pass.natures.plain(arrow.body as Expr);
		});
		if (plain || !names) return { ...e, args };
		this.pass.plan.reaches(this.pass.unit, '');
		const at = names.items.flatMap((_, i) => (reads(i) ? [lit(String(i))] : []));
		const read = call(this.pass.helper(READ_VALUES_AT), [{ kind: 'array', items: at }, ...args]);
		return { ...e, args: [{ kind: 'spread', operand: this.pass.wait(read) }] };
	}

	/** An argument whose value cannot change while another one is read. */
	private settled(e: Expr): boolean {
		if (e.kind === 'member' || e.kind === 'id')
			return this.pass.tags.locals.has(e) || helperCallee(e, this.imports) !== undefined;
		return isLiteral(e) || (e.kind === 'unary' && this.settled(e.operand));
	}
}

const isLiteral = (e: Expr): boolean => e.kind === 'str' || e.kind === 'lit' || e.kind === 'arrow';
