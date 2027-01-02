// Notes the changes of arrays: who has not seen each one, and what gives a variable another array.
import type * as B from '@babel/types';
import { find, isFunction, type Made } from '../desugar/rewrite';
import { patternNames, type Binding } from '../desugar/steps/bindings';
import { ROOT, plain, type Change } from './events';
import { family, keyOf, NOTHING, overlaps, type Holder, type Value } from './heap';
import { CHANGING, isReplaced } from './model';
import { CopyReader } from './copies';

/** Tells the holders of an array of its changes. */
export abstract class ChangeTracker extends CopyReader {
	/** A change of the array `target` is, or (with `value`) a store into the member it is. */
	protected change(target: B.Node, value: Value | null, how: string, node: B.Node): void {
		this.s.told.clear();
		const at = plain(target);
		let array: B.Node = at;
		let way: Holder[][];
		let changed: Value;
		if (how === 'store') {
			const part = this.part(at);
			if (!part) return;
			this.key(at);
			array = part.object;
			changed = this.eval(part.object);
			way = this.way(part.object);
			for (const n of changed) {
				if (part.step.startsWith('k:') && Number.isNaN(Number(part.step.slice(2)))) {
					if (this.kinds.get(n) === 'unknown') this.kinds.set(n, 'object');
				}
				const h = { node: n, step: part.step };
				const own = node.type === 'AssignmentExpression' ? this.place(node.right) : null;
				const isOnce =
					(node as Made).swaps ||
					(own && (this.s.isNear(own, h) || (!!value && this.s.isCopied(own, h, value))));
				if (value && !isOnce) this.s.repeat(h, value);
				this.write(h, value ?? NOTHING, !!own && this.s.isSame(own, h));
			}
			const isNew =
				node.type === 'AssignmentExpression' && plain(node.right).type === 'ArrayExpression';
			this.s.stored(value ?? NOTHING, isNew);
			// (`c.list = xs`, where `c` is one of two objects: the other one has not got it.)
			if (changed.size > 1 && value?.size)
				for (const n of changed) this.s.unsure.add(keyOf({ node: n, step: part.step }));
			// `cur[k] = v` of a `{ [k: string]: unknown }` changes an object, whatever its fields hold.
			const kind = this.model.kind(part.object) ?? '';
			if (/^(?:record|object)$/.test(kind)) return;
			if (kind === 'unknown' && this.byName(at)) return;
			changed = new Set(
				[...changed].filter(
					(n) => this.isArray(n) || (this.kinds.get(n) === 'unknown' && this.byIndex(at)),
				),
			);
		} else {
			way = this.way(at);
			changed = this.eval(at);
			for (const n of changed) if (this.kinds.get(n) === 'unknown') this.kinds.set(n, 'array');
			// (`stack.push(x)` of an object is a method of its class.)
			if (!/^(?:store|call|length)$/.test(how))
				changed = new Set([...changed].filter((n) => this.isArray(n)));
		}
		if (!changed.size || this.model.isListed(array)) return;
		// (`xs.push(1)` says that there is an array, and `xs?.push(1)` does not.)
		const [only, ...others] = way.at(-1) ?? [];
		if (node.type !== 'OptionalCallExpression' && only && !others.length) this.s.has(only);
		const change = this.note(node);
		if (!change) return;
		if (!way.length && how !== 'store' && this.direct) this.instead(change, at, changed);
		for (const n of changed) change.touched.add(n);
		this.spread(change, changed, way.at(-1) ?? []);
		// The array an array is in is a copy too, wherever else it is.
		for (let i = way.length - 1; i > 0; i--) {
			const inside = (way[i] ?? []).flatMap(({ node }) => (node && this.isArray(node) ? node : []));
			if (!inside.length) break;
			this.spread(change, new Set(inside), way[i - 1] ?? []);
		}
	}

	/** A function that is running calls itself: a parameter without a type is a copy in VBA. */
	protected changedCopy(b: Binding, given: Value): void {
		if (isReplaced(b)) return;
		for (const { id, parent: p } of b.uses) {
			if (p.type !== 'MemberExpression' || p.object !== id || p.property.type !== 'Identifier')
				continue;
			if (p.computed || !CHANGING.has(p.property.name)) continue;
			for (const n of given) if (this.kinds.get(n) === 'unknown') this.kinds.set(n, 'array');
			const changed = new Set([...given].filter((n) => this.isArray(n)));
			const change = changed.size ? this.note(p) : null;
			if (!change) return;
			for (const n of changed) change.touched.add(n);
			this.spread(change, changed, []);
			return;
		}
	}

	/** Notes where the array of a call is held, if it is the same place each time. */
	private instead(change: Change, at: B.Node, changed: Value): void {
		if (change.isVaried) return;
		const now = this.paths.instead(at, this.s, changed);
		const { instead } = change;
		if (!instead && !change.touched.size) change.instead = now;
		else if (!instead || !now || !this.paths.isSame(instead.path, now.path)) {
			change.isVaried = true;
			change.instead = null;
		}
	}

	/** `at[last] = v` with a text, of a value that may be an object: no item of an array. */
	protected byName(e: B.Node): boolean {
		if (e.type !== 'MemberExpression' || !e.computed) return false;
		const { property: key } = e;
		// (`for (const i in xs)` gives texts as well.)
		const isKey = (b: Binding | undefined): boolean =>
			!b || (b.uses.every((u) => u.parent.type !== 'ForInStatement') && !this.inHeader(b));
		if (key.type === 'Identifier' && !isKey(this.model.binding(key))) return false;
		return this.model.types.of(key)?.name === 'String';
	}

	/** Whether a variable is that of a `for (... in ...)` loop. */
	private inHeader({ node }: Binding): boolean {
		return (
			find(
				this.root,
				(n): n is B.ForInStatement =>
					n.type === 'ForInStatement' &&
					n.left.type === 'VariableDeclaration' &&
					n.left.declarations.some((d) => d === node),
			).length > 0
		);
	}

	protected byIndex(e: B.Node): boolean {
		if (e.type !== 'MemberExpression' || !e.computed) return false;
		const t = this.model.types.of(e.property);
		return e.property.type === 'NumericLiteral' || t?.name === 'Double' || t?.name === 'Long';
	}

	/** Every holder of the array but the one it was changed through has not seen the change. */
	protected spread(change: Change, changed: Value, through: readonly Holder[]): void {
		const own = new Map(through.map((h) => [keyOf(h), h]));
		const mine = [...changed];
		// `const r = rows[1]; r.push(1)`: no other row of a list that has each once.
		const origins = through.flatMap((h) => (h.node === null ? this.s.origins(h) : []));
		// (`cur[key].push(x)`, where `cur` is one of several objects: the array is in that one alone.)
		const isInside = through.length > 0 && through.every((h) => h.node !== null);
		const isOnce = (n: string): boolean => isInside && this.s.isOnce(n) && !this.s.isNamed(n);
		// The array is in one of several objects: another of them may have it too.
		const shared = (h: Holder, held: Value): boolean =>
			through.some(
				(o) =>
					keyOf(o) !== keyOf(h) &&
					[...(this.s.value(o) ?? NOTHING)].some((n) => held.has(n) && !isOnce(n)),
			);
		for (const [h, held] of [...this.s.holders()]) {
			const key = keyOf(h);
			if (!held.size) continue;
			const { node } = h;
			if (
				own.has(key) &&
				!shared(h, held) &&
				!(node && this.s.many.has(node) && this.s.isTwice(node))
			)
				continue;
			const beside =
				node !== null && through.some((o) => o.node !== null && family(o.node) === family(node));
			if (beside && !own.has(key) && !this.s.isTwice(node)) continue;
			const from = node === null ? [] : origins.filter((o) => o.node === node);
			const isOther = from.length > 0 && !from.some((o) => overlaps(o.step, h.step));
			if (isOther && !this.s.isTwice(node as string)) continue;
			if (node !== null && through.some((o) => o.node === null && this.s.hasLeft(o, node)))
				continue;
			const shares = mine.some(
				(n) =>
					(held.has(n) && !(node !== null && isOnce(n))) ||
					[...held].some((m) => m !== n && this.maybeSame(m, n)),
			);
			if (shares) this.s.mark(key, change);
		}
	}

	/** `g[i]` and `g[j]` may be one item. */
	protected maybeSame(a: string, b: string): boolean {
		// (`x.list`, and `o.list` of `const o = Array.isArray(x) ? x[0] : x`: see noArrays.)
		if (a !== b && (a.includes('~.') || b.includes('~.')))
			if (a.replaceAll('~.', '.') === b.replaceAll('~.', '.')) return true;
		const [i, j] = [a.lastIndexOf('.'), b.lastIndexOf('.')];
		if (i < 0 || a.slice(0, i) !== b.slice(0, j) || a.slice(0, i) === ROOT) return false;
		return overlaps(a.slice(i + 1), b.slice(j + 1));
	}

	protected note(node: B.Node): Change | null {
		const { site, direct } = this;
		if (!site) return null;
		const all = this.changes.get(node) ?? [];
		const known = all.find((c) => c.site.statement === site.statement && c.site.part === site.part);
		if (known) return known;
		const change: Change = {
			node,
			site,
			direct,
			instead: null,
			isVaried: false,
			repairs: new Map(),
			needed: new Set(),
			names: new Map(),
			touched: new Set(),
			counted: new Set(),
		};
		this.changes.set(node, [...all, change]);
		return change;
	}

	/** At the end of a statement: what would show each holder the changes it has not seen. */
	protected settle(): void {
		if (this.dead) return;
		for (const [key, changes] of this.s.stale) {
			for (const c of changes.keys()) {
				if (c.site.statement !== this.site?.statement || c.site.part !== this.site.part) continue;
				const [node, step] = [key.slice(0, key.indexOf('|')), key.slice(key.indexOf('|') + 1)];
				const h: Holder = { node: node || null, step };
				const repair = this.paths.repair(h, this.s, c.counted);
				const known = c.repairs.get(key);
				const same = known === undefined || (known && repair && this.paths.isSame(known, repair));
				c.repairs.set(key, same ? repair : null);
				if (!c.names.has(key)) c.names.set(key, this.paths.describe(h, this.s));
			}
		}
	}

	/** Notes that a variable has the array of the place it was given: `const xs = o.list`. */
	protected linked(target: B.Node, from: B.Node): void {
		const p = plain(from);
		// `rows[i] = row`: the item has the array of the variable.
		if (target.type === 'MemberExpression' && p.type === 'Identifier') {
			const [held, item] = [this.cellOf(p), this.place(target)];
			if (held && item && item.node !== null && item.step !== '*') this.s.link(held, item);
			return;
		}
		const cell = target.type === 'Identifier' ? this.cellOf(target) : null;
		if (!cell) return;
		// `const list = groups[key] ?? []`
		const taken =
			p.type === 'CallExpression' && p.callee.type === 'MemberExpression' ? p.callee : null;
		if (
			taken &&
			taken.property.type === 'Identifier' &&
			/^(?:pop|shift)$/.test(taken.property.name)
		) {
			if (this.model.kind(taken.object) !== 'array') return;
			for (const node of this.quietly(taken.object)) this.s.leave(cell, node);
			return;
		}
		const [old, made] =
			p.type === 'LogicalExpression' && p.operator !== '&&'
				? [p.left, plain(p.right)]
				: p.type === 'ConditionalExpression'
					? plain(p.consequent).type === 'ArrayExpression'
						? [p.alternate, plain(p.consequent)]
						: [p.consequent, plain(p.alternate)]
					: [null, null];
		if (old && made?.type === 'ArrayExpression') {
			const item = this.place(old);
			if (item && item.node !== null) this.s.approach(cell, item);
			return;
		}
		const last = this.place(from);
		if (!last) return;
		if (last.step !== '*' && keyOf(last) !== keyOf(cell)) this.s.link(cell, last);
	}

	protected declare(p: B.Node, value: Value | null, from: B.Node | null = null): void {
		if (p.type === 'TSParameterProperty') {
			this.declare(p.parameter, value);
			const self = this.frames.at(-1)?.self;
			for (const id of self ? patternNames(p) : [])
				for (const node of this.get(self as Holder)) {
					const v = this.eval(id);
					this.s.stored(v, false);
					this.write({ node, step: `k:${id.name}` }, v);
				}
			return;
		}
		if (p.type === 'Identifier') {
			const b = this.model.binding(p);
			if (!b) return;
			const cell = this.model.cell(b);
			this.refs.delete(cell);
			this.sure.delete(cell);
			if (from && isFunction(plain(from))) this.closures.set(cell, plain(from) as B.Function);
			this.write(
				{ node: null, step: cell },
				value ?? this.fresh(`${ROOT}.${cell}`, this.model.kind(p)),
			);
			this.moved(cell);
			return;
		}
		this.assignTo(p, value ?? this.fresh(`${ROOT}.p${this.idOf(p)}`, 'unknown'), from);
	}

	/** `{ a, ...rest }`: a new object that holds the same arrays as the old one. */
	private leftOver(
		p: B.ObjectPattern,
		rest: B.RestElement,
		value: Value,
		from: B.Node | null,
	): void {
		const taken = p.properties.map((x) =>
			x.type === 'ObjectProperty' && !x.computed ? `k:${this.name(x.key)}` : '',
		);
		const node = this.make(rest, 'record');
		for (const of of value) {
			const steps = new Set(this.s.items.get(of)?.keys() ?? []);
			for (const n of (from && this.model.types.of(from)?.shape?.names) ?? []) steps.add(`k:${n}`);
			for (const step of steps)
				if (!taken.includes(step)) this.put(node, step, this.read(new Set([of]), step, null));
		}
		this.assignTo(rest.argument, new Set([node]), null);
	}

	/** Stores a value into a target: a variable, a member or a pattern. */
	protected assignTo(target: B.Node, value: Value, from: B.Node | null): void {
		const p = plain(target);
		switch (p.type) {
			case 'VariableDeclaration':
				for (const d of p.declarations) this.assignTo(d.id, value, null);
				return;
			case 'Identifier': {
				const b = this.model.binding(p);
				if (!b) return;
				const h = this.cellOf(p);
				if (h) this.write(h, value);
				this.sure.delete(this.model.cell(b));
				this.moved(this.model.cell(b));
				return;
			}
			case 'MemberExpression': {
				this.change(p, value, 'store', from ?? p);
				return;
			}
			case 'AssignmentPattern':
				this.eval(p.right);
				return this.assignTo(p.left, value, null);
			case 'RestElement': {
				// A new array of what is left; of a parameter, anything.
				const node = this.make(p, 'array');
				if (value.size) this.put(node, '*', this.items(value));
				return this.assignTo(p.argument, new Set([node]), null);
			}
			case 'TSParameterProperty':
				return this.declare(p, value);
			case 'ArrayPattern':
				p.elements.forEach((x, i) => {
					if (x?.type === 'RestElement') this.assignTo(x, value, null);
					else if (x) this.assignTo(x, this.read(value, `k:${i}`, x), null);
				});
				return;
			case 'ObjectPattern':
				for (const x of p.properties) {
					if (x.type === 'RestElement') {
						this.leftOver(p, x, value, from);
						continue;
					}
					const key = x.computed ? null : this.name(x.key);
					this.assignTo(x.value, this.read(value, key === null ? '*' : `k:${key}`, x.value), null);
				}
				return;
			default:
		}
	}
}
