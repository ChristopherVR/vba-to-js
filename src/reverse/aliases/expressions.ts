// Follows expressions: what each gives, and what it changes on the way.
import type * as B from '@babel/types';
import { isFunction } from '../desugar/rewrite';
import { STEPS, plain, type State } from './events';
import { either, Heap, NOTHING, type Value } from './heap';
import { ChangeTracker } from './changes';
import { tellsNoArray, tellsNone } from './no-arrays';

/** `[]` and `{}`. */
const isEmpty = (e: B.Node): boolean =>
	(e.type === 'ArrayExpression' && !e.elements.length) ||
	(e.type === 'ObjectExpression' && !e.properties.length);

/** `o[k]` and `this.list` as a name, null for what may be another place each time. */
function placeName(e: B.Node): string | null {
	const at = plain(e);
	if (at.type === 'Identifier') return at.name;
	if (at.type === 'ThisExpression') return 'this';
	if (at.type !== 'MemberExpression') return null;
	const on = placeName(at.object);
	const key =
		at.property.type === 'StringLiteral' ? `'${at.property.value}'` : placeName(at.property);
	return on && key ? `${on}${at.computed ? `[${key}]` : `.${key}`}` : null;
}

/** What expressions give. */
export abstract class ExpressionFlow extends ChangeTracker {
	/** The pair of a key and a value that walking a Map gives. */
	protected abstract pair(e: B.Node, value: Value): string;

	/** What walking a value gives: `[...m]` of a Map has its pairs. */
	protected itemsOf(e: B.Node, value = this.eval(e)): Value {
		const items = this.items(value);
		return this.model.kind(e) === 'map' ? new Set([this.pair(e, items)]) : items;
	}

	/** What `if (items)` finds for a parameter, where the call tells; null when it does not. */
	protected truth(test: B.Node): boolean | null {
		const e = plain(test);
		if (e.type === 'UnaryExpression' && e.operator === '!') {
			const inner = this.truth(e.argument);
			return inner === null ? null : !inner;
		}
		if (e.type === 'BinaryExpression' && /^[!=]==?$/.test(e.operator)) {
			const none = plain(e.right);
			if (none.type !== 'Identifier' || none.name !== 'undefined') return null;
			const found = this.truth(e.left);
			return found === null ? null : found === e.operator.startsWith('!');
		}
		const b = e.type === 'Identifier' ? this.model.binding(e) : undefined;
		return (b && this.sure.get(this.model.cell(b))) ?? null;
	}

	/**
	 * What a variable cannot hold where a test came out one way: no array where `Array.isArray(x)` is
	 * false, and nothing at all where `x === undefined` or `typeof x === 'string'` is true.
	 */
	protected narrow(test: B.Node, is: boolean): void {
		const e = plain(test);
		if (e.type === 'UnaryExpression' && e.operator === '!') return this.narrow(e.argument, !is);
		if (e.type === 'LogicalExpression' && e.operator !== '??') {
			if (is !== (e.operator === '&&'))
				return this.branches([
					() => this.narrow(e.left, is),
					() => {
						this.narrow(e.left, !is);
						this.narrow(e.right, is);
					},
				]);
			this.narrow(e.left, is);
			return this.narrow(e.right, is);
		}
		const keep = (of: B.Node, test: (n: string) => boolean): void => {
			const cell = of.type === 'Identifier' ? this.cellOf(of) : null;
			const held = cell && cell.node === null ? this.s.cells.get(cell.step) : undefined;
			if (cell && held?.size) this.s.cells.set(cell.step, new Set([...held].filter(test)));
			const name = of.type === 'Identifier' ? null : placeName(of);
			if (name) this.s.told.set(name, test);
		};
		const has = (of: B.Node): void => {
			const cell = of.type === 'Identifier' ? this.cellOf(of) : null;
			if (!cell) return;
			this.s.has(cell);
			// A list that is not there yet does not come this way.
			if (this.s.value(cell)?.size === 0 && this.model.kind(of) === 'array') this.dead = true;
		};
		if (e.type === 'Identifier') return is ? has(e) : keep(e, () => false);
		if (e.type === 'CallExpression' && !is) {
			const { callee, arguments: args } = e;
			const isTest =
				callee.type === 'MemberExpression' &&
				callee.object.type === 'Identifier' &&
				callee.object.name === 'Array' &&
				callee.property.type === 'Identifier' &&
				callee.property.name === 'isArray';
			if (isTest && args[0]) keep(plain(args[0]), (n) => !this.isArray(n));
		}
		if (e.type !== 'BinaryExpression' || !/^[!=]==?$/.test(e.operator)) return;
		const [a, b] = [plain(e.left), plain(e.right)];
		const isNone = b.type === 'NullLiteral' || (b.type === 'Identifier' && b.name === 'undefined');
		const isType = a.type === 'UnaryExpression' && a.operator === 'typeof';
		if (is !== e.operator.startsWith('=')) {
			if (isType && b.type === 'StringLiteral' && b.value === 'object')
				keep(plain(a.argument), () => false);
			return isNone ? has(a) : undefined;
		}
		if (isNone) keep(a, () => false);
		if (isType && b.type === 'StringLiteral' && b.value !== 'object')
			keep(plain(a.argument), () => false);
	}

	protected branches(all: readonly (() => void)[]): void {
		const start = this.s;
		const ends: State[] = [];
		for (const run of all) {
			this.s = start.clone();
			this.dead = false;
			run();
			if (!this.dead) ends.push(this.s);
		}
		this.dead = true;
		this.meet(ends);
	}

	/** Goes on from where the paths that lead here meet. */
	protected meet(states: readonly State[]): void {
		for (const state of states) {
			this.s = this.dead ? state : this.join(this.s, state);
			this.dead = false;
		}
	}

	protected join(a: State, b: State): State {
		// (Paths that meet with many objects in them cost more than an expression does.)
		this.steps += (a.cells.size + a.items.size) >> 3;
		return Heap.join(a, b, (h) => this.initial(h));
	}

	/** What an expression gives. */
	protected eval(e: B.Node): Value {
		if (++this.steps > STEPS || this.dead) return NOTHING;
		switch (e.type) {
			case 'Identifier': {
				const h = this.cellOf(e);
				if (!h) return NOTHING;
				const b = this.model.binding(e);
				if (b?.kind === 'function' || this.model.isText(e)) return NOTHING;
				const v = this.get(h, this.model.kind(e));
				this.readHolder(h);
				this.named(e, v);
				return v;
			}
			case 'ThisExpression': {
				const self = this.frames.at(-1)?.self;
				return self ? this.get(self, 'object') : NOTHING;
			}
			case 'MemberExpression':
			case 'OptionalMemberExpression': {
				const getter = this.model.getter(e);
				if (getter) return this.enter(getter, [], this.eval(e.object), null, false);
				const part = this.part(e);
				const object = this.eval(e.object);
				if (e.computed) this.eval(e.property);
				if (!part || this.model.isSimple(e)) return NOTHING;
				const held = this.read(object, part.step, e);
				// `if (!Array.isArray(o[k])) o[k] = [o[k]]`: what the test has just told.
				const test = this.s.told.size ? this.s.told.get(placeName(e) ?? '') : undefined;
				return test ? new Set([...held].filter(test)) : held;
			}
			case 'ParenthesizedExpression':
			case 'TSAsExpression':
			case 'TSNonNullExpression':
			case 'TSSatisfiesExpression':
			case 'TSTypeAssertion':
			case 'AwaitExpression':
				return this.eval(e.type === 'AwaitExpression' ? e.argument : e.expression);
			case 'ArrayExpression': {
				const items = e.elements.map((x) =>
					!x ? NOTHING : x.type === 'SpreadElement' ? this.itemsOf(x.argument) : this.eval(x),
				);
				const node = this.make(e, 'array');
				const known = !e.elements.some((x) => x?.type === 'SpreadElement');
				items.forEach((v, i) => this.put(node, known ? `k:${i}` : '*', v));
				return new Set([node]);
			}
			case 'ObjectExpression':
				return this.object(e);
			case 'ConditionalExpression': {
				this.eval(e.test);
				const truth = this.truth(e.test);
				if (truth !== null) return this.eval(truth ? e.consequent : e.alternate);
				const [a, b] = [plain(e.consequent), plain(e.alternate)];
				// `Array.isArray(o) ? [] : {}` is one new thing, not one of two.
				const isNew = [a, b].every((x) => isEmpty(x));
				if (isNew && a.type !== b.type) return new Set([this.make(e, 'unknown')]);
				const other = [a, b].find((x) => tellsNoArray(e.test, x === a, x));
				if (other) {
					const rest = this.choose([other === a ? e.alternate : e.consequent, null]);
					return either(rest, this.noArrays(this.eval(other)));
				}
				return this.choose([
					tellsNone(e.test, true, a) ? null : e.consequent,
					tellsNone(e.test, false, b) ? null : e.alternate,
				]);
			}
			case 'LogicalExpression': {
				const left = this.eval(e.left);
				if (e.operator !== '&&' && this.truth(e.left)) return left;
				return either(e.operator === '&&' ? NOTHING : left, this.choose([e.right, null]));
			}
			case 'SequenceExpression':
				return e.expressions.map((x) => this.eval(x)).at(-1) ?? NOTHING;
			case 'AssignmentExpression':
				return this.assignment(e);
			case 'UpdateExpression': {
				this.eval(e.argument);
				this.assignTo(e.argument, NOTHING, e);
				return NOTHING;
			}
			case 'BinaryExpression':
				this.eval(e.left);
				this.eval(e.right);
				return NOTHING;
			case 'UnaryExpression':
				this.eval(e.argument);
				return NOTHING;
			case 'TemplateLiteral':
				for (const x of e.expressions) this.deep(this.eval(x));
				return NOTHING;
			case 'CallExpression':
			case 'OptionalCallExpression':
				return this.call(e);
			case 'NewExpression':
				return this.construct(e);
			default:
				return NOTHING;
		}
	}

	protected choose(all: readonly (B.Node | null)[]): Value {
		let out = NOTHING;
		const outer = this.made;
		this.made = new Set();
		const some = all.flatMap((e) => (e ? [() => void (out = either(out, this.eval(e)))] : []));
		// Where nothing was made, what has the name of a thing made in another way is an older one.
		const none = (): void => this.made.forEach((node) => this.s.age(node));
		this.branches(some.length < all.length ? [...some, none] : some);
		for (const node of this.made) outer.add(node);
		this.made = outer;
		return out;
	}

	/** What a value may be when it is no array: an object that is known by another name from here on. */
	private noArrays(value: Value): Value {
		const out = [...value].flatMap((n) => {
			if (this.isArray(n)) return [];
			return this.kinds.get(n) === 'unknown' ? [...this.fresh(`${n}~`, 'object')] : [n];
		});
		return new Set(out);
	}

	protected object(e: B.ObjectExpression): Value {
		const fields: [string, Value][] = [];
		for (const p of e.properties) {
			if (p.type === 'SpreadElement') {
				fields.push(...this.copied(p.argument, this.eval(p.argument)));
			} else if (p.type === 'ObjectProperty') {
				const name = p.computed ? null : this.name(p.key);
				fields.push([
					name === null ? this.paths.step(p.key, null) : `k:${name}`,
					this.eval(p.value),
				]);
			}
		}
		const node = this.make(e, 'record');
		for (const [step, v] of fields) this.put(node, step, v);
		return new Set([node]);
	}

	protected assignment(e: B.AssignmentExpression): Value {
		const left = plain(e.left);
		if (e.operator !== '=') {
			const was = this.eval(left);
			if (!/^(?:\?\?|\|\||&&)=$/.test(e.operator)) {
				this.eval(e.right);
				this.assignTo(left, NOTHING, e);
				return NOTHING;
			}
			let out = was;
			this.branches([
				() => {
					const v = this.eval(e.right);
					this.assignTo(left, v, e);
					out = either(out, v);
				},
				() => {},
			]);
			return out;
		}
		if (left.type === 'MemberExpression' && !left.computed && left.property.type === 'Identifier')
			if (left.property.name === 'length' && this.model.kind(left.object) !== 'object') {
				this.eval(e.right);
				this.collapse(this.eval(left.object));
				this.change(left.object, null, 'length', e);
				return NOTHING;
			}
		const v = this.eval(e.right);
		if (left.type === 'Identifier' && isFunction(plain(e.right))) {
			const b = this.model.binding(left);
			if (b) this.closures.set(this.model.cell(b), plain(e.right) as B.Function);
		}
		this.assignTo(left, v, e);
		this.linked(left, e.right);
		return v;
	}

	protected abstract call(e: B.CallExpression | B.OptionalCallExpression): Value;

	protected abstract construct(e: B.NewExpression): Value;

	/** Follows a function of the program from a call of it. */
	protected abstract enter(
		fn: B.Function,
		args: readonly B.Node[],
		self: Value | null,
		call: B.CallExpression | B.NewExpression | null,
		byRef: boolean,
	): Value;
}
