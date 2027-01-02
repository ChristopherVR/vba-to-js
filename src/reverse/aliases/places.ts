// Reads the places of the arrays of a program while it is followed: which holders an expression
// names, what they have, and which of them someone reads.
import type * as B from '@babel/types';
import { patternNames } from '../desugar/steps/bindings';
import {
	ROOT,
	STEPS,
	plain,
	type Change,
	type Frame,
	type Jumps,
	type Site,
	type State,
} from './events';
import { either, Heap, keyOf, NOTHING, overlaps, type Holder, type Kind, type Value } from './heap';
import type { Model } from './model';
import { Paths } from './paths';

/** What is known of the arrays where the program is followed. */
export abstract class PlaceReader {
	protected s: State = new Heap<Change>();
	protected dead = false;
	protected readonly frames: Frame[] = [];
	protected readonly jumps: Jumps[] = [];
	protected readonly kinds = new Map<string, Kind>();
	/** Nodes whose fields are what they were at the start. */
	protected readonly open = new Set<string>([ROOT]);
	/** Parameters and variables that are another holder of the caller. */
	protected readonly refs = new Map<string, Holder>();
	/** Parameters that the call being followed gives an array or an object, or nothing. */
	protected readonly sure = new Map<string, boolean>();
	protected readonly sites = new Map<B.Node, string>();
	protected readonly closures = new Map<string, B.Function>();
	protected site: Site | null = null;
	protected steps = 0;
	readonly changes = new Map<B.Node, Change[]>();
	/** Whether a call now stores back an argument that it did not before. */
	lent = false;
	protected readonly paths: Paths;

	constructor(
		protected readonly model: Model,
		readonly root: B.Function | B.Program,
	) {
		this.paths = new Paths(model, root);
		this.paths.isMap = (node) => this.kinds.get(node) === 'map';
	}

	/** Whether the function is too long to follow to its end. */
	get isCut(): boolean {
		return this.steps >= STEPS;
	}

	protected get direct(): boolean {
		return this.frames.length === 1;
	}

	/** The end of a variable, unless a closure keeps it. */
	protected end(id: B.Identifier): void {
		const b = this.model.binding(id);
		if (!b) return;
		this.moved(this.model.cell(b));
		if (!this.model.isCaptured(b)) this.s.drop(this.model.cell(b));
	}

	/** The arrays and objects that were made since a choice began. */
	protected made = new Set<string>();

	/** A value nothing was known of before. */
	protected fresh(node: string, kind: Kind | null): Value {
		if (kind === null) return NOTHING;
		this.kinds.set(node, kind);
		this.open.add(node);
		return new Set([node]);
	}

	/** A variable got another value: the keys that name it are of other items now. */
	protected moved(cell: string): void {
		for (const node of [...this.s.items.keys()]) this.s.blur(node, (x) => x.includes(`${cell};`));
	}

	/** Stores a value. `isKnown`: the holder has the very same array already. */
	protected write(h: Holder, value: Value, isKnown = false): void {
		this.s.set(h, value, isKnown);
	}

	protected name(key: B.Node): string | null {
		if (key.type === 'Identifier') return key.name;
		return key.type === 'StringLiteral' || key.type === 'NumericLiteral' ? String(key.value) : null;
	}

	/** The holder a variable is, or the one of the caller that it stands for. */
	protected cellOf(id: B.Identifier): Holder | null {
		const b = this.model.binding(id);
		if (!b || b.kind === 'class' || b.kind === 'import' || b.kind === 'other') return null;
		const cell = this.model.cell(b);
		return this.refs.get(cell) ?? { node: null, step: cell };
	}

	/** What a holder has had from the start. */
	protected initial(h: Holder): Value {
		if (h.node === null) {
			const b = this.model.bindingOf(h.step);
			// A variable declared in a branch has nothing in the other.
			if (!b || (b.fn === this.root && b.kind !== 'parameter')) return NOTHING;
			if (b.fn !== null && this.frames.some((f) => f.fn === b.fn)) return NOTHING;
			if (b.fn === null && this.root.type === 'Program') return NOTHING;
			if (b.kind === 'function') return NOTHING;
			const id = patternNames(b.node.type === 'VariableDeclarator' ? b.node.id : b.node).find(
				(x) => x.name === b.name,
			);
			return this.fresh(`${ROOT}.${h.step}`, this.model.kind(id));
		}
		if (!this.open.has(h.node)) return NOTHING;
		// A list that goes on without an end is one item from some depth on.
		const deep = h.node.split('.').length > 5;
		return new Set([deep ? h.node : `${h.node}.${h.step}`]);
	}

	protected get(h: Holder, kind: Kind | null = 'unknown'): Value {
		const known = this.s.get(h);
		if (known) return known;
		if (kind === null) return NOTHING;
		const v = this.initial(h);
		for (const n of v)
			if (n !== h.node) {
				this.open.add(n);
				if (!this.kinds.has(n)) this.kinds.set(n, kind);
				if (h.step === '*' || (h.node && this.s.many.has(h.node))) this.s.many.add(n);
			}
		this.s.init(h, v);
		return v;
	}

	/** What an item or a field of a value is. `e` is the expression that reads it. */
	protected read(from: Value, step: string, e: B.Node | null): Value {
		const kind = e ? this.model.kind(e) : 'unknown';
		let out = NOTHING;
		for (const node of from) {
			let v = this.s.value({ node, step });
			if (!v) {
				v = this.get({ node, step }, kind);
				// What was stored under a key that may be this one.
				for (const [other, held] of this.s.items.get(node) ?? [])
					if (other !== step && overlaps(other, step))
						v = either(v, new Set([...held].filter((n) => !n.startsWith(`${node}.`))));
				this.s.init({ node, step }, v);
			}
			this.seen(node, step);
			out = either(out, v);
		}
		if (kind && kind !== 'unknown')
			for (const n of out) if (this.kinds.get(n) === 'unknown') this.kinds.set(n, kind);
		return out;
	}

	protected items(from: Value): Value {
		let out = NOTHING;
		for (const node of from) {
			for (const [step] of [...(this.s.items.get(node) ?? [])])
				out = either(out, this.read(new Set([node]), step, null));
			if (this.open.has(node)) out = either(out, this.read(new Set([node]), '*', null));
		}
		return out;
	}

	/** Notes a read of an item: the changes it has not seen must be shown to it. */
	protected seen(node: string, step: string): void {
		for (const [other] of this.s.items.get(node) ?? [])
			if (overlaps(other, step)) this.readHolder({ node, step: other });
	}

	protected readHolder(h: Holder): void {
		const key = keyOf(h);
		for (const [c, at] of this.s.stale.get(key) ?? []) {
			c.needed.add(at);
			if (!c.names.has(at)) c.names.set(at, this.paths.describe(h));
		}
	}

	/** Reads all that can be reached from a value: it is printed, given away or lives on. */
	protected deep(value: Value): void {
		const done = new Set<string>();
		const visit = (v: Value): void => {
			for (const node of v) {
				if (done.has(node)) continue;
				done.add(node);
				for (const [step, held] of [...(this.s.items.get(node) ?? [])]) {
					this.readHolder({ node, step });
					visit(held);
				}
			}
		};
		visit(value);
	}

	protected isArray(node: string): boolean {
		return this.kinds.get(node) === 'array';
	}

	/**
	 * The holders on the way to an expression: `o`, then `list` of it, then an item of that. Each step
	 * has the field of every object it may be.
	 */
	protected way(e: B.Node): Holder[][] {
		const at = plain(e);
		if (at.type === 'Identifier') {
			const h = this.cellOf(at);
			return h ? [[h]] : [];
		}
		if (at.type === 'ThisExpression') {
			const self = this.frames.at(-1)?.self;
			return self ? [[self]] : [];
		}
		// `(o[k] ??= []).push(x)`
		if (at.type === 'AssignmentExpression' && /^(?:\?\?|\|\|)=$/.test(at.operator))
			return this.way(at.left);
		const part = this.part(at);
		if (!part) return [];
		const { object, step } = part;
		const before = this.way(object);
		return [...before, [...this.eval(object)].map((node) => ({ node, step }))];
	}

	/** The holders a place may be; none for what is no place. */
	protected places(e: B.Node): readonly Holder[] {
		const way = this.way(e);
		return way.length === this.length(e) ? (way.at(-1) ?? []) : [];
	}

	/** The one holder a place is, when it is plain which. */
	protected place(e: B.Node): Holder | null {
		const [only, ...more] = this.places(e);
		return only && !more.length ? only : null;
	}

	/** `o.a`, `o[k]` and `m.get(k)` as the object and the key. */
	protected part(e: B.Node): { object: B.Expression; step: string } | null {
		if (e.type === 'MemberExpression' || e.type === 'OptionalMemberExpression') {
			if (e.object.type === 'Super' || this.model.getter(e)) return null;
			if (this.isLength(e)) return null;
			const step =
				!e.computed && e.property.type === 'Identifier'
					? `k:${e.property.name}`
					: this.paths.step(e.property, e.object);
			return { object: e.object, step };
		}
		if (e.type !== 'CallExpression' && e.type !== 'OptionalCallExpression') return null;
		const { callee, arguments: args } = e;
		if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression')
			return null;
		if (callee.property.type !== 'Identifier' || !args[0]) return null;
		const at = callee.property.name === 'at' ? constantOf(args[0]) : null;
		if (at !== null && at >= -1 && this.model.kind(callee.object) === 'array')
			return { object: callee.object as B.Expression, step: at < 0 ? 'last' : `k:${at}` };
		if (callee.property.name !== 'get') return null;
		if (this.model.kind(callee.object) !== 'map') return null;
		return { object: callee.object as B.Expression, step: this.paths.step(args[0], null) };
	}

	protected isLength(e: B.MemberExpression | B.OptionalMemberExpression): boolean {
		if (e.computed || e.property.type !== 'Identifier' || e.property.name !== 'length')
			return false;
		return !/^(?:record|object)$/.test(this.model.kind(e.object) ?? '');
	}

	/** How many parts a path has. */
	protected length(e: B.Node): number {
		const part = this.part(plain(e));
		return part ? this.length(part.object) + 1 : 1;
	}

	protected idOf(n: B.Node): string {
		let id = this.sites.get(n);
		if (!id) this.sites.set(n, (id = String(this.sites.size)));
		return id;
	}

	/** An object or array made here. */
	protected make(e: B.Node, kind: Kind, part = ''): string {
		const node = `n${this.idOf(e)}${this.frames.map((f) => f.at).join('')}${part}`;
		this.s.age(node);
		this.made.add(node);
		this.kinds.set(node, kind);
		this.kinds.set(`${node}'`, kind);
		this.s.fields(node);
		return node;
	}

	protected put(node: string, step: string, v: Value): void {
		this.s.repeat({ node, step }, v);
		this.s.stored(v, false);
		if (step === '*') this.s.init({ node, step }, either(this.s.get({ node, step }) ?? NOTHING, v));
		else this.s.init({ node, step }, v);
	}

	protected key(e: B.Node): void {
		if (e.type === 'MemberExpression' && e.computed) this.eval(e.property);
	}

	protected all(list: readonly (B.Node | null | undefined)[]): Value {
		let out = NOTHING;
		for (const e of list)
			if (e) out = either(out, this.eval(e.type === 'SpreadElement' ? e.argument : e));
		return out;
	}

	/** The items of an array are at other places now. */
	protected collapse(arrays: Value): void {
		for (const n of arrays) this.s.blur(n, () => true);
	}

	/** A value that was evaluated before, as reading it again shows it to nobody. */
	protected quietly(e: B.Node): Value {
		return this.places(e).length ? this.eval(e) : NOTHING;
	}

	/** What an expression gives. */
	protected abstract eval(e: B.Node): Value;
}

/** `2` or `-1`, written as a number. */
function constantOf(e: B.Node): number | null {
	if (e.type === 'UnaryExpression' && e.operator === '-') {
		const n = constantOf(e.argument);
		return n === null ? null : -n;
	}
	return e.type === 'NumericLiteral' && Number.isInteger(e.value) ? e.value : null;
}
