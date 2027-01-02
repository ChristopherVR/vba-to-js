// Keeps the order of evaluation TypeScript has. An operand that VBA needs statements for (`i++`, an
// assignment used as a value, `box.items.pop()`) has them written before the statement, so they
// would run before the operands on its left are read; and Office itself reads a variable after a call
// that stands further right. An operand whose value, or whose effects, would show the difference is
// kept in a temporary first:
//
//   console.log(i, i++);     kept = i
//                            old = i
//                            i = i + 1
//                            Debug.Print CStr(kept) & " " & CStr(old)
//
// `run` is the one place that does so for expressions with several operands, and `targets.store` for
// the target of an assignment. Both write nothing unless two operands use the same place and one changes
// it (`effects.ts`), so other code stays as it is.
import type * as B from '@babel/types';
import { isLentTo } from '../aliases/lent';
import type { ExpressionWriter } from '../expressions';
import { bare } from '../substitutes/bare';
import { isNumber } from '../substitutes/numbers';
import { withoutMarks } from '../own-names';
import type { Out } from '../syntax';
import { SupportLibrary } from '../support';
import { typeNamed } from '../types';
import { checkpoint } from './checkpoint';
import { conflict, overlap } from './effects';
import { CHANGES_ARRAY, isValue, Places, type Slot } from './places';
import { HAS_OPERANDS, withOperands, type CallShape } from './slots';
import { TargetOrder } from './targets';
import { hasCalls, hasMembers, isInPlace, isLate, isSettled } from './vba-order';

interface Frame {
	readonly slots: Map<B.Node, Slot>;
	written: number;
}

export class OperandOrder {
	/** Expressions whose operands are in order as they are. */
	private readonly settled = new WeakSet<B.Node>();
	/** What an expression written before keeps, by the place of the operand. */
	private readonly decided = new WeakMap<B.Node, ReadonlySet<number>>();
	private readonly frames: Frame[] = [];

	private readonly places: Places;
	/** The order of assignments, and of what changes a field in place. */
	readonly targets: TargetOrder;

	constructor(private readonly x: ExpressionWriter) {
		this.places = new Places(x);
		this.targets = new TargetOrder(x, this.places, (e) => this.hold(e));
	}

	/** Writes an operand, noting what it needed for the expression it is part of. */
	record(e: B.Node, write: () => Out): Out {
		const slots = this.frames.flatMap((f) => {
			const slot = f.slots.get(e);
			return slot ? [{ f, slot }] : [];
		});
		if (!slots.length) return write();
		for (const { f, slot } of slots) if (slot.text === null) slot.at = f.written++;
		const before = this.x.proc.prelude.length;
		const out = write();
		for (const { slot } of slots) {
			slot.text = out.text;
			slot.lines ||= this.x.proc.prelude.length > before;
		}
		return out;
	}

	/** Writes an expression with its operands in order. */
	run<T extends B.Node, R>(e: T, write: (e: T) => R): R {
		if (!this.places.active || !HAS_OPERANDS(e) || this.settled.has(e)) return write(e);
		const known = this.decided.get(e);
		if (known) return this.kept(e, known, write);
		const slots = this.slots(e);
		const first = [...this.printsLater(e, slots), ...this.changesCopy(e, slots)];
		const meet = (a: Slot, i: number): boolean =>
			slots.some((b, k) => k > i && conflict(a.effects, b.effects));
		if (!first.length && !slots.some(meet)) {
			this.settled.add(e);
			return write(e);
		}
		const back = checkpoint(this.x);
		const frame: Frame = { slots: new Map(), written: 0 };
		for (const slot of slots)
			for (let n: B.Node = slot.node; ; n = (n as B.TSAsExpression).expression) {
				frame.slots.set(n, slot);
				if (!('expression' in n) || bare(n) === n) break;
			}
		this.frames.push(frame);
		let out: R;
		try {
			out = write(e);
		} finally {
			this.frames.pop();
		}
		const keep = this.decide(e, slots, first);
		this.decided.set(e, keep);
		if (!keep.size) return out;
		back();
		return this.kept(e, keep, write);
	}

	/** Writes an expression with some of its operands in temporaries, made in order. */
	private kept<T extends B.Node, R>(e: T, keep: ReadonlySet<number>, write: (e: T) => R): R {
		if (!keep.size) return write(e);
		const text = e.type === 'TemplateLiteral';
		let i = 0;
		const next = withOperands(
			e,
			(node, role) => {
				if (!keep.has(i++)) return node;
				return this.hold(role === 'spread' ? this.spreadNow(e, node) : node, text);
			},
			this.shape(e),
		);
		this.settled.add(next);
		return write(next);
	}

	private slots(e: B.Node): Slot[] {
		const out: Slot[] = [];
		withOperands(
			e,
			(node, role) => {
				out.push(this.places.slot(node, role));
				return node;
			},
			this.shape(e),
		);
		return out;
	}

	private shape(e: B.Node): CallShape {
		const { x } = this;
		const callee = e.type === 'CallExpression' ? e.callee : null;
		const method =
			callee?.type === 'MemberExpression' && callee.property.type === 'Identifier'
				? callee.property.name
				: '';
		// A method of the library reads what it is given; a function can change an array it gets.
		const lends =
			callee?.type === 'Identifier' || (method !== '' && this.places.isOwnMethod(method));
		return {
			isValue: (n) =>
				n.type === 'Identifier' ? this.places.isVariable(n) : n.type !== 'ThisExpression',
			isObject: (n) => this.places.isObject(n),
			isPlace: (n) => CHANGES_ARRAY.test(method) && !this.places.isObject(n),
			isLent: (n) => {
				if (isLentTo(e, n)) return true;
				const at = bare(n);
				if (!lends || at.type !== 'MemberExpression' || !at.computed) return false;
				const t = x.kindOf(at);
				if (t && !t.array && !t.list && (t.object || t.name !== 'Variant')) return false;
				// The item itself is changed later: what it holds now is passed.
				const own = new Set(this.x.functions.placesOf(at, this.places.surroundings));
				const later = (e as B.CallExpression).arguments;
				return !later.some((a) => a !== n && overlap(this.places.effects(a).writes, own));
			},
		};
	}

	/** The operands that have to be kept, by their place: `first`, and what is before them. */
	private decide(e: B.Node, slots: readonly Slot[], first: readonly number[]): Set<number> {
		const keep = new Set(first);
		const isPrint = this.isPrint(e);
		for (let i = slots.length - 1; i >= 0; i--) {
			const a = slots[i] as Slot;
			for (let k = i + 1; k < slots.length && !keep.has(i); k++) {
				const b = slots[k] as Slot;
				if (!conflict(a.effects, b.effects)) continue;
				if (isPrint && keep.has(k) && this.isSameList(a, b)) continue;
				const ahead = b.lines || b.text === null;
				if (keep.has(k) || (ahead ? !this.isSettled(a) || a.at > b.at : !this.inOrder(e, a, b)))
					keep.add(i);
			}
		}
		return keep;
	}

	/** Whether nothing tells what a value is, so it may be a list. */
	private isOpen(e: B.Node): boolean {
		const t = this.x.kindOf(e);
		return !t || (t.name === 'Variant' && !t.list && !t.array && !t.big);
	}

	/**
	 * Whether a list that is printed is still the same one after `b`, with other items perhaps:
	 * TypeScript prints what it holds in the end, so it is read then. (A temporary would be a copy.)
	 */
	private isSameList(a: Slot, b: Slot): boolean {
		const at = bare(a.node);
		if (at.type !== 'Identifier' && (at.type !== 'MemberExpression' || at.computed)) return false;
		if (at.type === 'MemberExpression' && this.makesList(at)) return false;
		// (Of a value of no known kind, a store by a name worked out may be into this very member.)
		if (!this.x.isArray(a.node) && (!this.isOpen(a.node) || b.effects.writes.has('p:*')))
			return false;
		if (b.effects.writes.has('?')) return false;
		if (a.effects.reads.has('p:size') || a.effects.reads.has('p:length')) return false;
		const { reads, writes } = a.effects;
		return !writes.size && ![...reads].some((p) => p !== 'e' && b.effects.writes.has(p));
	}

	/** Whether a getter gives the member, and not just what a field holds: `get all() { return [...this.list]; }`. */
	private makesList({ property: p }: B.MemberExpression): boolean {
		const all = p.type === 'Identifier' ? this.x.functions.getter(p.name) : [];
		return all.some((m) => {
			const [only, ...others] = (m as B.ClassMethod).body.body;
			const gives = only?.type === 'ReturnStatement' && !others.length ? only.argument : null;
			return !gives || !/^(?:Identifier|MemberExpression)$/.test(bare(gives).type);
		});
	}

	private isSettled(a: Slot): boolean {
		return a.text !== null && isSettled(a.text, (name) => this.x.temps.has(name));
	}

	/** Whether VBA evaluates two operands in their order where they stand. */
	private inOrder(e: B.Node, a: Slot, b: Slot): boolean {
		if (a.text === null || b.text === null) return false;
		if (a.at > b.at || !isValue(a) || !isValue(b)) return false;
		if (e.type === 'ObjectExpression' && e.properties.some((p) => p.type === 'SpreadElement'))
			return false;
		const { proc } = this.x;
		const isVariable = (name: string): boolean =>
			proc.declaredAs(name) !== undefined || this.variableNames().has(name.toLowerCase());
		if (this.isSettled(a)) return true;
		const adds = e.type === 'BinaryExpression' && !(e.operator === '+' && this.x.isString(e));
		if (b.effects.writes.size === 0 && !hasCalls(b.text, isVariable))
			return !adds || !hasMembers(b.text) || !(hasMembers(a.text) || hasCalls(a.text, isVariable));
		const isOfModule = (module: string, name: string): boolean => {
			const found = this.x.ctx.program.modules.get(module.toLowerCase());
			return !!found && !found.functions.has(name.toLowerCase());
		};
		if (isLate(a.text, isVariable, isOfModule)) return false;
		if (this.isPrint(e)) return true;
		if (adds) return false;
		return isInPlace(b.text, isVariable, (name) => {
			const own = withoutMarks(name);
			return SupportLibrary.takesMany(own) || this.x.functions.hasSeveral(own);
		});
	}

	/** The VBA names of the variables in scope. */
	private variableNames(): Set<string> {
		const { proc, ctx } = this.x;
		const all = [...proc.locals.values(), ...ctx.globals.values()];
		return new Set(all.map((v) => v.vbaName.toLowerCase()));
	}

	/** `console.log(...)`: what `Debug.Print` is given runs from left to right. */
	private isPrint(e: B.Node): boolean {
		if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return false;
		const { object } = e.callee;
		return (
			object.type === 'Identifier' && object.name === 'console' && !this.places.isVariable(object)
		);
	}

	/**
	 * `console.log(xs, xs.push(4))` prints `xs` with its new item: what changes the parts of a value
	 * that is printed runs before the text of it is made.
	 */
	private printsLater(e: B.Node, slots: readonly Slot[]): number[] {
		if (!this.isPrint(e)) return [];
		return slots.flatMap((b, k) =>
			slots.slice(0, k).some((a) => {
				if (!/^(?:Identifier|MemberExpression)$/.test(bare(a.node).type)) return false;
				if (!this.x.isArray(a.node) && !this.places.isObject(a.node))
					return this.isOpen(a.node) && this.isSameList(a, b) && b.effects.writes.has('e');
				return overlap(b.effects.writes, new Set(['e', 'p:*']));
			})
				? [k]
				: [],
		);
	}

	/**
	 * `this.log.push(this.work())`: the array is taken into a variable to change it and stored back, so
	 * what is added runs first when it may change the array itself.
	 */
	private changesCopy(e: B.Node, slots: readonly Slot[]): number[] {
		if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return [];
		const { object, property } = e.callee;
		if (property.type !== 'Identifier' || !CHANGES_ARRAY.test(property.name)) return [];
		if (object.type === 'Super' || this.places.isObject(object)) return [];
		if (/^[A-Za-z_]\w*$/.test(this.x.probe(object))) return [];
		return this.places.changesPlace(object, slots);
	}

	/** What a Map, a Set or a record that is spread out has now: a copy, as a temporary would share it. */
	private spreadNow(e: B.Node, node: B.Expression): B.Expression {
		if (!this.places.isObject(node)) return node;
		const spread = { type: 'SpreadElement', argument: node, loc: node.loc } as B.SpreadElement;
		return (
			e.type === 'ObjectExpression'
				? { type: 'ObjectExpression', properties: [spread], loc: node.loc }
				: { type: 'ArrayExpression', elements: [spread], loc: node.loc }
		) as B.Expression;
	}

	/** An operand evaluated now: a name for the temporary it is in. */
	hold(e: B.Expression, asText = false): B.Expression {
		const { x } = this;
		// (What stands for null depends on where it goes.)
		if (e.type === 'NullLiteral' && !asText) return e;
		const type = x.kindOf(e);
		const plain = !!type && !type.list && !type.array && !type.big;
		if (asText && !(plain && (isNumber(type.name) || type.name === 'String'))) {
			const { text } = x.sub.library.text(e);
			const t = x.temp('kept', typeNamed('String'));
			x.before(() => x.st.emit(`${t} = ${text}`));
			return x.alias(t, typeNamed('String'));
		}
		const { text } = x.write(e);
		if (/^[A-Za-z_]\w*$/.test(text) && x.temps.has(text)) return x.alias(text, type);
		// An item of `[1, 2]` is a Long to VBA, but the array can hold 2.5 as well.
		const held = plain && /^(?:Long|Integer)$/.test(type.name) ? typeNamed('Double') : type;
		const t = x.temp('kept', held);
		x.before(() => x.st.emit(x.store(t, e, text, held)));
		return x.alias(t, type);
	}

	/** Whether an expression does something besides giving its value. */
	changesAnything(e: B.Node): boolean {
		return this.places.active && this.places.effects(e).writes.size > 0;
	}

	writesOf(e: B.Node): ReadonlySet<string> {
		return this.places.effects(e).writes;
	}

	/** The names of the place an expression is, for `writesOf`. */
	placesOf(e: B.Expression): ReadonlySet<string> {
		const at = bare(e);
		if (at.type !== 'MemberExpression') return new Set();
		return new Set(this.x.functions.placesOf(at, this.places.surroundings));
	}

	/** Whether the declarations before one have to be written first. */
	declares(before: readonly B.VariableDeclarator[], d: B.VariableDeclarator): boolean {
		if (!this.places.active) return false;
		const own = this.places.effects(d);
		return before.some((b) => {
			const { reads, writes } = this.places.effects(b);
			const names = this.places.effects({
				type: 'AssignmentExpression',
				operator: '=',
				left: b.id,
				right: { type: 'NullLiteral' },
			} as B.AssignmentExpression).writes;
			return conflict({ reads, writes: new Set([...writes, ...names]) }, own);
		});
	}
}
