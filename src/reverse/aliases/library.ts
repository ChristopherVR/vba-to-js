// Follows the methods of arrays, Maps, Sets and the library, with the callbacks they run in place.
import type * as B from '@babel/types';
import { block, find, isFunction } from '../desugar/rewrite';
import { patternNames } from '../desugar/steps/bindings';
import { ROOT, type Frame } from './events';
import { either, family, NOTHING, type Kind, type Value } from './heap';
import { CHANGING, WALKING } from './model';
import { ExpressionFlow } from './expressions';

/** What the library's methods do to arrays. */
export abstract class LibraryFlow extends ExpressionFlow {
	protected library(e: B.CallExpression | B.OptionalCallExpression, name: string): Value {
		const args = e.arguments.map((a) =>
			isFunction(a) ? NOTHING : this.eval(a.type === 'SpreadElement' ? a.argument : a),
		);
		const [first = NOTHING] = args;
		const made = (kind: Kind, v: Value): Value => {
			const node = this.make(e, kind, kind === 'unknown' ? ':' : '');
			this.put(node, '*', v);
			return new Set([node]);
		};
		switch (name) {
			case 'values':
				return made('array', this.items(first));
			case 'entries':
				return made('array', made('unknown', this.items(first)));
			case 'freeze':
			case 'resolve':
				return first;
			case 'assign': {
				for (const [i, from] of args.entries()) {
					const given = e.arguments[i] as B.Node;
					const source = given.type === 'SpreadElement' ? given.argument : given;
					if (i > 0)
						for (const [step, v] of this.copied(source, from))
							for (const to of first) {
								this.s.stored(v, false);
								this.write({ node: to, step }, v);
							}
				}
				return first;
			}
			case 'from': {
				const [from, fn] = e.arguments;
				const items = from ? this.itemsOf(from, first) : NOTHING;
				return made('array', fn && isFunction(fn) ? this.walk(fn, [items]) : items);
			}
			default:
				for (const v of args) this.deep(v);
				if (
					e.callee.type === 'MemberExpression' &&
					/^(?:JSON|Object)$/.test((e.callee.object as B.Identifier).name ?? '')
				)
					return new Set([this.make(e, this.model.kind(e) ?? 'unknown')]);
				return NOTHING;
		}
	}

	/** A method of an array, a Map, a Set, a text or a value of which nothing is known. */
	protected method(
		e: B.CallExpression | B.OptionalCallExpression,
		object: B.Expression,
		name: string,
	): Value {
		const kind = this.model.kind(object);
		const on = this.eval(object);
		const [fn] = e.arguments;
		const made = (v: Value, from = NOTHING): Value => {
			const node = this.make(e, 'array');
			if (from.size) {
				// A copy has each item once if the list has.
				this.s.stored(v, false);
				this.s.init({ node, step: '*' }, v);
				for (const n of from) if (this.s.isTwice(n)) this.s.twice.add(family(node));
			} else this.put(node, '*', v);
			return new Set([node]);
		};
		if (kind === 'map' || kind === 'set') {
			const args = e.arguments.map((a) => (isFunction(a) ? NOTHING : this.eval(a)));
			if (name === 'set' || name === 'add') {
				const step = name === 'set' && e.arguments[0] ? this.paths.step(e.arguments[0], null) : '*';
				const v = args[name === 'set' ? 1 : 0] ?? NOTHING;
				const given = name === 'set' && e.arguments[1] ? this.place(e.arguments[1]) : null;
				for (const node of on) {
					const h = { node, step };
					if (!(given && this.s.isNear(given, h))) this.s.repeat(h, v);
					this.s.stored(v, false);
					this.write(h, v);
				}
				return on;
			}
			if (name === 'forEach' && fn && isFunction(fn)) {
				const [, key] = fn.params;
				const counted = key?.type === 'Identifier' ? this.model.binding(key) : undefined;
				const step = counted ? `x:${this.model.cell(counted)};` : `e:${this.idOf(fn)}`;
				if (!counted) this.paths.item(step, fn);
				return this.walk(
					fn,
					() => [kind === 'set' ? this.items(on) : this.read(on, step, null), NOTHING, on],
					step,
					on,
				);
			}
			if (name === 'values') return made(this.items(on), on);
			if (name === 'entries') return made(new Set([this.pair(e, this.items(on))]));
			return NOTHING;
		}
		if (fn && isFunction(fn) && WALKING.has(name))
			return this.walked(e, object, name, fn, on, made);
		const args = e.arguments.map((a) => this.eval(a.type === 'SpreadElement' ? a.argument : a));
		if (CHANGING.has(name) && kind !== 'record')
			return this.changed(e, object, name, args, on, made);
		switch (name) {
			case 'slice':
			case 'toSorted':
			case 'toReversed':
				return kind === null ? NOTHING : made(this.items(on), on);
			case 'concat': {
				let v = this.items(on);
				for (const a of args)
					for (const n of a)
						v = either(v, this.isArray(n) ? this.items(new Set([n])) : new Set([n]));
				return made(v);
			}
			case 'at': {
				const part = this.part(e);
				return part ? this.read(on, part.step, e) : this.items(on);
			}
			case 'find':
				return this.items(on);
			case 'keys':
			case 'split':
			case 'match':
				return NOTHING;
			case 'join':
				this.deep(on);
				return NOTHING;
			default:
		}
		for (const a of args) this.deep(a);
		if (kind === 'record' || kind === 'object' || kind === 'unknown') {
			this.deep(on);
			if (this.model.kind(e) !== null && kind !== 'unknown') this.others();
			return kind === 'unknown'
				? NOTHING
				: this.fresh(`${ROOT}.c${this.idOf(e)}`, this.model.kind(e));
		}
		return NOTHING;
	}

	/** One of the pairs of `m.entries()`. */
	protected pair(e: B.Node, v: Value): string {
		const node = this.make(e, 'array', ':');
		this.s.stored(v, false);
		this.s.init({ node, step: '*' }, v);
		return node;
	}

	protected changed(
		e: B.CallExpression | B.OptionalCallExpression,
		object: B.Expression,
		name: string,
		args: readonly Value[],
		from: Value,
		made: (v: Value, from?: Value) => Value,
	): Value {
		// (`cur[key].push(x)`, where `cur[key]` was an object in another turn of the loop.)
		const lists = [...from].filter((n) => !/^(?:record|object)$/.test(this.kinds.get(n) ?? ''));
		const on: Value = lists.length ? new Set(lists) : from;
		const were = /^(?:pop|shift|splice)$/.test(name) ? this.items(on) : NOTHING;
		if (name === 'push') for (const n of on) this.s.blur(n, (step) => step === 'last');
		else this.collapse(on);
		const spread = e.arguments.some((a) => a.type === 'SpreadElement');
		if (/^(?:push|unshift|fill|splice)$/.test(name)) {
			const given = name === 'fill' ? args.slice(0, 1) : name === 'splice' ? args.slice(2) : args;
			given.forEach((v, i) => {
				const isSpread = e.arguments[i]?.type === 'SpreadElement';
				const last = name === 'push' && !spread && i === given.length - 1;
				for (const node of on)
					if (last) {
						const given =
							e.arguments[i]?.type === 'Identifier' ? this.place(e.arguments[i] as B.Node) : null;
						const back = !!given && this.s.hasLeft(given, node);
						// An item that was taken out is in the list once when it is back.
						this.s.repeat({ node, step: 'last' }, back ? NOTHING : v);
						this.s.fields(node).set('last', v);
						this.s.stale.delete(`${node}|last`);
						if (given && back) this.s.back(given, node);
						this.s.stored(v, false);
					} else this.put(node, '*', isSpread ? this.items(v) : v);
			});
		}
		this.change(object, null, name, e);
		if (name === 'splice') return made(were);
		return name === 'sort' || name === 'reverse' || name === 'fill' ? on : were;
	}

	protected walked(
		e: B.CallExpression | B.OptionalCallExpression,
		object: B.Expression,
		name: string,
		fn: B.Function,
		on: Value,
		made: (v: Value, from?: Value) => Value,
	): Value {
		const { model } = this;
		if (name === 'sort') {
			this.walk(fn, () => [this.items(on), this.items(on)]);
			this.collapse(on);
			this.change(object, null, name, e);
			return on;
		}
		if (name.startsWith('reduce')) {
			const start = e.arguments[1] ? this.eval(e.arguments[1]) : this.items(on);
			return either(
				start,
				this.walk(fn, () => [start, this.items(on), NOTHING, on]),
			);
		}
		const [, index] = fn.params;
		const counted = index?.type === 'Identifier' ? model.binding(index) : undefined;
		const step = counted ? `x:${model.cell(counted)};` : `e:${this.idOf(fn)}`;
		if (!counted) this.paths.item(step, fn);
		const v = this.walk(fn, () => [this.read(on, step, null), NOTHING, on], step, on);
		if (name === 'map') return this.isOwn(fn, v) ? this.several(made, v) : made(v);
		if (name === 'flatMap') return made(this.items(v));
		if (name === 'filter') return made(this.items(on), on);
		return name.startsWith('find') && name !== 'findIndex' ? this.items(on) : NOTHING;
	}

	/** A callback that runs for each item, where it stands. */
	protected walk(fn: B.Function, args: Value[] | (() => Value[]), step = '', on = NOTHING): Value {
		let out = NOTHING;
		const outer = this.jumps.splice(0);
		const site = this.site;
		this.renew(fn, new Set([...on, ...(Array.isArray(args) ? args.flatMap((v) => [...v]) : [])]));
		this.loop(
			fn,
			() => {},
			block([]),
			() => {
				const given = Array.isArray(args) ? args : args();
				fn.params.forEach((p, i) => {
					// The index first: the key of the item names it.
					if (p.type === 'Identifier') this.declare(p, i === 0 ? NOTHING : (given[i] ?? NOTHING));
				});
				fn.params.forEach((p, i) => {
					if (i === 0 || p.type !== 'Identifier')
						this.assignTo(p, (Array.isArray(args) ? given : args())[i] ?? NOTHING, null);
				});
				const [one] = fn.params;
				const cell = step && one?.type === 'Identifier' ? this.cellOf(one) : null;
				const [node, ...more] = on;
				if (cell && node && !more.length) this.s.link(cell, { node, step });
				const frame = this.frames.at(-1) as Frame;
				const inner: Frame = { fn: frame.fn, returns: [], self: frame.self, at: frame.at };
				this.frames[this.frames.length - 1] = inner;
				this.body(fn);
				this.frames[this.frames.length - 1] = frame;
				if (!this.dead) inner.returns.push({ state: this.s, value: NOTHING });
				this.dead = true;
				for (const r of inner.returns) out = either(out, r.value);
				this.meet(inner.returns.map((r) => r.state));
				for (const p of fn.params) for (const id of patternNames(p)) this.end(id);
			},
		);
		this.site = site;
		this.jumps.push(...outer);
		return out;
	}

	/**
	 * What a callback made when it ran before is old now. Said here, it is so where the callback does
	 * not run at all too, and what it makes next is not taken for the same.
	 */
	private renew(fn: B.Function, used: Value): void {
		let ids = this.madeIn.get(fn);
		if (!ids) {
			const made = find(fn, (n): n is B.Node => /Expression$/.test(n.type));
			this.madeIn.set(fn, (ids = new Set(made.map((n) => String(this.idOf(n))))));
		}
		const known = ids;
		for (const node of [...this.s.items.keys()]) {
			if (node.endsWith("'") || used.has(node) || !/^n\d/.test(node)) continue;
			if (node.match(/\d+/g)?.some((n) => known.has(n))) this.s.age(node);
		}
	}

	/** Whether each run of a callback gives an array of its own. */
	private isOwn(fn: B.Function, v: Value): boolean {
		const known = this.madeIn.get(fn);
		return [...v].every((n) => {
			if (n.endsWith("'") || !/^n\d/.test(n)) return false;
			return !!n.match(/\d+/g)?.some((id) => known?.has(id));
		});
	}

	/** The list of what a callback made: several arrays, none of which is in it twice. */
	private several(made: (v: Value) => Value, v: Value): Value {
		const list = made(NOTHING);
		for (const n of v) this.s.many.add(n);
		for (const node of list) this.s.init({ node, step: '*' }, v);
		return list;
	}

	private readonly madeIn = new WeakMap<B.Node, ReadonlySet<string>>();

	/** What functions elsewhere can see. */
	protected others(): void {
		for (const [cell, v] of this.s.cells) {
			const b = this.model.bindingOf(cell);
			if (!b || (b.fn !== null && !this.model.isCaptured(b))) continue;
			this.readHolder({ node: null, step: cell });
			this.deep(v);
		}
	}

	protected abstract body(fn: B.Function): void;

	protected abstract loop(
		s: B.Node,
		head: (() => void) | null,
		body: B.Node,
		update?: () => void,
	): void;
}
