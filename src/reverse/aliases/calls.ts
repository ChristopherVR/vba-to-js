// Follows calls of the program's functions, constructors and getters: what they change of what they
// are given is seen through a variable that VBA passes by reference, and stored back otherwise.
import type * as B from '@babel/types';
import { isFunction } from '../desugar/rewrite';
import type { Binding } from '../desugar/steps/bindings';
import { DEPTH, ROOT, plain, type Frame } from './events';
import { either, NOTHING, type Holder, type Kind, type Value } from './heap';
import { lend } from './lent';
import { LibraryFlow } from './library';
import { isReplaced } from './model';
import { givesNew } from './new-values';

/** With more implementations of a method than this, a call of it from inside one isn't followed. */
const MANY = 3;

/** What calls of the program do to arrays. */
export abstract class CallFlow extends LibraryFlow {
	protected call(e: B.CallExpression | B.OptionalCallExpression): Value {
		const { model } = this;
		const callee = plain(e.callee);
		const part = this.part(e);
		if (part) {
			const object = this.eval(part.object);
			for (const a of e.arguments) this.eval(a);
			return this.read(object, part.step, e);
		}
		const target = model.callee(callee);
		const given = callee.type === 'Identifier' ? this.cellOf(callee) : null;
		const held = given?.node === null ? this.closures.get(given.step) : undefined;
		if (!target && held) return this.enter(held, e.arguments, null, e as B.CallExpression, true);
		const others = model.implementers(callee);
		if (others.length) {
			const self = this.eval((callee as B.MemberExpression).object);
			const all = [...(target ? [target.fn] : []), ...others];
			// (`inner.check(v)` in a class that wraps another: each of many would call all of them again.)
			const isAgain =
				all.length > MANY && all.some((fn) => this.frames.some((frame) => frame.fn === fn));
			let out = NOTHING;
			this.branches(
				all.map((fn) => () => {
					const call = e as B.CallExpression;
					out = either(out, this.enter(fn, e.arguments, self, call, true, isAgain));
				}),
			);
			return out;
		}
		if (target) {
			const self =
				callee.type === 'MemberExpression' && target.method ? this.eval(callee.object) : null;
			return this.enter(target.fn, e.arguments, self, e as B.CallExpression, target.byRef);
		}
		if (callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression') {
			const name =
				!callee.computed && callee.property.type === 'Identifier' ? callee.property.name : '';
			if (model.isLibrary(callee.object)) return this.library(e, name);
			const cls = model.types.classOf(model.types.of(callee.object));
			if (!cls) return this.method(e, callee.object as B.Expression, name);
			this.deep(this.eval(callee.object));
		} else if (callee.type !== 'Identifier') this.eval(callee);
		else if (model.isLibrary(callee) || !model.binding(callee)) {
			this.deep(this.all(e.arguments));
			return NOTHING;
		}
		// A function that is not known may read whatever it can get at.
		this.deep(this.all(e.arguments));
		this.others();
		return this.fresh(`${ROOT}.c${this.idOf(e)}`, model.kind(e));
	}

	protected construct(e: B.NewExpression): Value {
		const { callee } = e;
		const name = callee.type === 'Identifier' ? callee.name : '';
		const cls = this.model.made(e);
		if (!cls) {
			const args = e.arguments.map((a) => this.eval(a.type === 'SpreadElement' ? a.argument : a));
			const kind: Kind = name.endsWith('Map')
				? 'map'
				: name.endsWith('Set')
					? 'set'
					: name === 'Array'
						? 'array'
						: 'object';
			const [first = NOTHING] = args;
			const pairs = kind === 'map' && this.model.kind(e.arguments[0]) !== 'map';
			const v =
				kind === 'array' || kind === 'object'
					? NOTHING
					: pairs
						? this.pairs(first)
						: this.items(first);
			const node = this.make(e, kind);
			if (v.size) this.put(node, '*', v);
			return new Set([node]);
		}
		const node = this.make(e, 'object');
		const self: Value = new Set([node]);
		const cell: Holder = { node: null, step: ` this${this.frames.length}` };
		this.frames.push({
			fn: cls,
			returns: [],
			self: { node: null, step: '' },
			at: `-${this.idOf(e)}`,
		});
		for (const m of cls.body.body)
			if (m.type === 'ClassProperty' && !m.static && m.value && !isFunction(m.value))
				this.put(node, `k:${this.name(m.key)}`, this.eval(m.value));
		this.frames.pop();
		const init = cls.body.body.find(
			(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
		);
		if (init) this.enter(init, e.arguments, self, e, false);
		else this.all(e.arguments);
		this.s.drop(cell.step);
		return self;
	}

	/** What the pairs of `new Map([['a', xs]])` hold. */
	protected pairs(list: Value): Value {
		let out = NOTHING;
		for (const p of this.items(list)) out = either(out, this.items(new Set([p])));
		return out;
	}

	/** What each parameter gets; from `...rows` on, any of the items and what follows them. */
	private given(args: readonly B.Node[], count: number): Value[] {
		const values = args.map((a) =>
			isFunction(a)
				? NOTHING
				: a.type === 'SpreadElement'
					? this.items(this.eval(a.argument))
					: this.eval(a),
		);
		const at = args.findIndex((a) => a.type === 'SpreadElement');
		if (at < 0) return values;
		const any = values.slice(at).reduce(either, NOTHING);
		return Array.from({ length: Math.max(count, args.length) }, (_, i) =>
			i < at ? (values[i] ?? NOTHING) : any,
		);
	}

	/** Follows a function of the program from a call of it. */
	protected enter(
		fn: B.Function,
		args: readonly B.Node[],
		self: Value | null,
		call: B.CallExpression | B.NewExpression | null,
		byRef: boolean,
		isAgain = false,
	): Value {
		const values = this.given(args, fn.params.length);
		const busy = isAgain || this.frames.some((f) => f.fn === fn) || this.frames.length > DEPTH;
		if (busy || fn.generator || fn === this.root) {
			for (const v of [...values, self ?? NOTHING]) this.deep(v);
			fn.params.forEach((p, i) => {
				const [b, a] = [p.type === 'Identifier' ? this.model.binding(p) : undefined, args[i]];
				if (b && a && call && !this.paths.isList(p, fn)) this.changedCopy(b, values[i] ?? NOTHING);
				if (!b || !a || !call || !this.isGiven(p, b, fn) || !this.paths.mayChange(b)) return;
				this.change(a, null, 'call', call);
				const from = this.places(a);
				if (byRef && from.length && !this.sharedWith(a) && lend(call, i)) this.lent = true;
			});
			const kind = this.model.kindOf(this.model.types.result(fn));
			if (call && kind !== null && !fn.generator && givesNew(fn, (e) => this.model.binding(e))) {
				const node = this.make(call, kind, 'r');
				for (const n of [node, `${node}'`]) this.open.add(n);
				if (kind !== 'array')
					for (const [step, v] of this.copiedAgain(fn, args, values)) this.put(node, step, v);
				return new Set([node]);
			}
			return this.fresh(`${ROOT}.f${this.idOf(fn)}`, kind);
		}
		const depth = this.frames.length;
		const at = call ? `-${this.idOf(call)}` : '-';
		const holder: Holder | null = self
			? { node: null, step: ` this${depth}` }
			: fn.type === 'ArrowFunctionExpression'
				? (this.frames.at(-1)?.self ?? null)
				: null;
		if (self && holder) this.s.init(holder, self);
		const lent: { index: number; param: Holder; from: readonly Holder[] }[] = [];
		const shared: (Holder | null)[] = fn.params.map((p, i) => {
			const a = args[i];
			const b = p.type === 'Identifier' ? this.model.binding(p) : undefined;
			if (!a || !b || !this.isGiven(p, b, fn)) return null;
			return byRef || a.type === 'Identifier' ? this.sharedWith(a) : null;
		});
		fn.params.forEach((p, i) => {
			const target = p.type === 'TSParameterProperty' ? p.parameter : p;
			const id = target.type === 'AssignmentPattern' ? target.left : target;
			const ref = shared[i];
			const run = args[i] && this.functionOf(args[i] as B.Node);
			if (run && id.type === 'Identifier') {
				const f = this.model.binding(id);
				if (f && !f.uses.some((u) => u.write)) this.closures.set(this.model.cell(f), run);
			}
			const b = id.type === 'Identifier' ? this.model.binding(id) : undefined;
			if (b && ref) {
				this.refs.set(this.model.cell(b), ref);
				this.supplied(b, p, args[i]);
				return;
			}
			this.frames.push({ fn, returns: [], self: holder, at });
			const rest = p.type === 'RestElement';
			if (target.type === 'AssignmentPattern' && !args[i])
				this.declare(p.type === 'TSParameterProperty' ? p : id, this.eval(target.right));
			else if (rest) {
				const node = this.make(p, 'array');
				for (const v of values.slice(i)) this.put(node, '*', v);
				this.declare(p.argument, new Set([node]));
			} else if (p.type === 'TSParameterProperty' || id.type === 'Identifier')
				this.declare(p.type === 'TSParameterProperty' ? p : id, values[i] ?? NOTHING);
			else this.assignTo(id, values[i] ?? NOTHING, null);
			this.frames.pop();
			if (b && call) this.supplied(b, p, args[i]);
			if (!b || !call || !byRef || !this.isGiven(p, b, fn)) return;
			const from = args[i] ? this.places(args[i] as B.Node) : [];
			if (!from.length) return;
			const param = { node: null, step: this.model.cell(b) };
			if (from.length === 1) this.s.link(param, from[0] as Holder);
			this.s.take(param, from);
			lent.push({ index: i, param, from });
		});
		const frame: Frame = { fn, returns: [], self: holder, at };
		this.frames.push(frame);
		const outer = this.jumps.splice(0);
		this.body(fn);
		this.jumps.push(...outer);
		if (!this.dead) frame.returns.push({ state: this.s, value: NOTHING });
		let out = NOTHING;
		for (const r of frame.returns) out = either(out, r.value);
		this.dead = true;
		this.meet(frame.returns.map((r) => r.state));
		this.frames.pop();
		for (const { index, param, from } of lent)
			if (this.s.putBack(from, param)) if (lend(call as B.Node, index)) this.lent = true;
		for (const cell of [...this.s.cells.keys()]) {
			const b = this.model.bindingOf(cell);
			if (b?.fn === fn && !this.model.isCaptured(b)) this.s.drop(cell);
		}
		if (self && holder) this.s.drop(holder.step);
		return out;
	}

	/** The function of the program that a value is, when it is plain which. */
	protected functionOf(e: B.Node): B.Function | null {
		const at = plain(e);
		return at.type === 'Identifier' || isFunction(at) ? (this.model.callee(at)?.fn ?? null) : null;
	}

	/** Notes whether a call gives a parameter something, when the types say so. */
	protected supplied(b: Binding, p: B.Node, a: B.Node | undefined): void {
		const cell = this.model.cell(b);
		const t = a && a.type !== 'SpreadElement' ? this.model.types.of(a) : null;
		const kind = this.model.kindOf(t);
		if (!a && p.type === 'Identifier') this.sure.set(cell, false);
		else if (t && !t.missing && kind !== null && kind !== 'unknown') this.sure.set(cell, true);
		else this.sure.delete(cell);
	}

	/** Whether a parameter is the array of the caller all along: it is given no other, nor kept. */
	protected isGiven(p: B.Node, b: Binding, fn: B.Function): boolean {
		if (!this.paths.isList(p, fn) || this.model.isCaptured(b)) return false;
		return this.model.given.has(b.name) || !isReplaced(b);
	}

	/** The variable or own field that VBA passes by reference; null for what it copies. */
	protected sharedWith(a: B.Node): Holder | null {
		if (a.type === 'Identifier') {
			const b = this.model.binding(a);
			return b && !this.model.isCaptured(b) ? this.cellOf(a) : null;
		}
		if (!this.model.isOwnField(a)) return null;
		const [node, ...more] = this.eval((a as B.MemberExpression).object);
		return node && !more.length
			? { node, step: `k:${((a as B.MemberExpression).property as B.Identifier).name}` }
			: null;
	}
}
