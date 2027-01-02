// The holders of arrays as expressions of the program: which key a member access names, and the
// statement that stores an array where a copy of it is out of date (`o.list = xs`).
import type * as B from '@babel/types';
import { copyOf, find, id, member, run, store, type Made } from '../desugar/rewrite';
import {
	binaryExpression,
	callExpression,
	numericLiteral,
	stringLiteral,
	thisExpression,
} from './build';
import { isArrayType } from '../value-functions';
import type { Binding } from '../desugar/steps/bindings';
import { keyOf, type Heap, type Holder, type Value } from './heap';
import { CHANGING, type Model } from './model';

const NAME = /^[A-Za-z_$][\w$]*$/;

/** `o.name`, or `o['a-b']`. */
const field = (object: B.Expression, name: string): B.MemberExpression =>
	NAME.test(name)
		? member(object, name)
		: ({
				...member(object, ''),
				computed: true,
				property: /^\d+$/.test(name) ? numericLiteral(Number(name)) : stringLiteral(name),
			} as B.MemberExpression);

const item = (object: B.Expression, key: B.Expression): B.MemberExpression =>
	({ ...member(object, ''), computed: true, property: key }) as B.MemberExpression;

export class Paths {
	private readonly keys = new Map<string, B.Expression>();
	private readonly loops = new Map<string, B.Node>();

	constructor(
		private readonly model: Model,
		private readonly root: B.Function | B.Program,
	) {}

	/** Whether a parameter is an array that VBA takes by reference. */
	isList(p: B.Node, fn: B.Node | null): boolean {
		if (p.type !== 'Identifier' || p.typeAnnotation?.type !== 'TSTypeAnnotation') return false;
		const t = this.model.program.typeOf(p.typeAnnotation.typeAnnotation);
		if (!t || !(t.array || t.list)) return false;
		// `Apply` takes by reference what is written as an array.
		return !fn || this.model.isProcedure(fn) || isArrayType(p.typeAnnotation.typeAnnotation);
	}

	/** Whether what a function does to a parameter is seen by its caller. */
	isShared(b: Binding): boolean {
		const { root } = this;
		if (root.type === 'Program' || (root.type === 'ClassMethod' && root.kind !== 'method'))
			return false;
		return this.isList(b.node, root) && !this.model.isCaptured(b);
	}

	/** Whether a function changes a parameter, or gives it to something that may. */
	mayChange(b: Binding): boolean {
		return b.uses.some(({ parent: p, id, write }) => {
			if (write) return !!(p as Made).sameArray;
			if (p.type === 'CallExpression') return p.callee !== id;
			if (p.type !== 'MemberExpression' || p.object !== id) return false;
			return p.computed || (p.property.type === 'Identifier' && CHANGING.has(p.property.name));
		});
	}

	/** Whether a function is a constant that is called and nothing else. */
	onlyCalled(fn: B.Node): boolean {
		const { model } = this;
		if (fn.type === 'FunctionDeclaration' && fn.id) {
			const b = model.binding(fn.id);
			return (
				!!b && b.uses.every((u) => u.parent.type === 'CallExpression' && u.parent.callee === u.id)
			);
		}
		const b = model.types.constantOf(fn);
		return (
			!!b &&
			b.uses.every(
				(u) => !u.write && u.parent.type === 'CallExpression' && u.parent.callee === u.id,
			)
		);
	}

	/** The key of a computed member as a text that is the same for the same item. */
	step(key: B.Node, object: B.Node | null): string {
		if (key.type === 'StringLiteral' || key.type === 'NumericLiteral') return `k:${key.value}`;
		if (object && key.type === 'BinaryExpression' && key.operator === '-') {
			const { left, right } = key;
			if (left.type === 'MemberExpression' && right.type === 'NumericLiteral' && right.value === 1)
				if (
					!left.computed &&
					left.property.type === 'Identifier' &&
					left.property.name === 'length'
				) {
					const text = this.text(left.object);
					if (text !== null && text === this.text(object)) return 'last';
				}
		}
		const text = this.text(key);
		if (text === null) return '*';
		const step = `x:${text}`;
		if (!this.keys.has(step)) this.keys.set(step, copyOf(key) as B.Expression);
		return step;
	}

	/** Says that a key stands for the item a loop is at. */
	item(step: string, loop: B.Node): void {
		this.loops.set(step, loop);
	}

	/** An expression without effects as a text; null for another one. */
	private text(e: B.Node): string | null {
		switch (e.type) {
			case 'Identifier': {
				const b = this.model.binding(e);
				return b ? `${this.model.cell(b)};` : null;
			}
			case 'StringLiteral':
			case 'NumericLiteral':
				return JSON.stringify(e.value);
			case 'ThisExpression':
				return 'this';
			case 'TSNonNullExpression':
			case 'TSAsExpression':
			case 'ParenthesizedExpression':
				return this.text(e.expression);
			case 'BinaryExpression': {
				const [l, r] = [this.text(e.left), this.text(e.right)];
				return l === null || r === null ? null : `(${l}${e.operator}${r})`;
			}
			case 'TemplateLiteral': {
				const parts = e.expressions.map((x) => this.text(x));
				if (parts.includes(null)) return null;
				return `\`${e.quasis.map((q, i) => q.value.raw + (parts[i] ?? '')).join('$')}\``;
			}
			case 'MemberExpression': {
				if (e.computed || e.property.type !== 'Identifier' || this.model.getter(e)) return null;
				const from = this.text(e.object);
				return from === null ? null : `${from}.${e.property.name}`;
			}
			default:
				return null;
		}
	}

	/** Whether two statements are the same. */
	isSame(a: B.Node, b: B.Node): boolean {
		const text = (n: B.Node): string =>
			JSON.stringify(n, (k, v) => (/^(?:loc|from|start|end|extra)$/.test(k) ? undefined : v));
		return text(a) === text(b);
	}

	/** Whether a variable is one of the function that is followed, or of one in it or around it. */
	private isSeen({ fn }: Binding): boolean {
		const { root } = this;
		const isIn = (outer: B.Node, inner: B.Node): boolean =>
			outer === inner || find(outer, (n): n is B.Node => n === inner).length > 0;
		if (!fn || fn === root) return true;
		const seen = this.seen.get(fn) ?? (isIn(root, fn) || isIn(fn, root));
		this.seen.set(fn, seen);
		return seen;
	}

	private readonly seen = new Map<B.Node, boolean>();

	/** A variable by its name, where no other of that name hides it. */
	private variable(cell: string, s: Heap<unknown>): B.Expression | null {
		const b = this.model.bindingOf(cell);
		if (!b || !this.isSeen(b)) return null;
		for (const other of s.cells.keys())
			if (other !== cell && this.model.bindingOf(other)?.name === b.name) return null;
		return id(b.name);
	}

	private stepOf(object: B.Expression, step: string): B.MemberExpression | null {
		if (step.startsWith('k:')) {
			return field(object, step.slice(2));
		}
		if (step === 'last')
			return item(
				object,
				binaryExpression('-', member(copyOf(object), 'length'), numericLiteral(1)),
			);
		const key = this.keys.get(step);
		if (key) return item(object, copyOf(key));
		const counter = /^x:([^;"'`()]+);$/.exec(step);
		const b = counter ? this.model.bindingOf(counter[1] as string) : undefined;
		return b ? item(object, id(b.name)) : null;
	}

	/** Whether a node is a Map, as `Flow` found it. */
	isMap: (node: string) => boolean = () => false;

	/** An expression for an object or array, by variables and fields that are up to date. */
	private object(node: string, s: Heap<unknown>, depth: number): B.Expression | null {
		if (depth > 4) return null;
		if (s.many.has(node)) return null;
		for (const h of s.withOnly(node)) {
			if (s.stale.get(keyOf(h))?.size) continue;
			const e = this.read(h, s, depth + 1);
			if (e) return e;
		}
		return null;
	}

	/** An expression that reads a holder. */
	read(h: Holder, s: Heap<unknown>, depth = 0): B.Expression | null {
		if (h.node === 'root') return h.step === 'k:this' ? thisExpression() : null;
		if (h.node === null) return this.variable(h.step, s);
		if (h.step === '*' || h.step.startsWith('e:')) return null;
		const object = this.object(h.node, s, depth);
		const place = object && this.stepOf(object, h.step);
		if (!place || !this.isMap(h.node)) return place;
		return callExpression(member(place.object, 'get'), [this.keyIn(place)]);
	}

	private keyIn(e: B.MemberExpression): B.Expression {
		return e.computed
			? (e.property as B.Expression)
			: stringLiteral((e.property as B.Identifier).name);
	}

	/** The statement that gives a holder the array as it is now, from a holder that has it. */
	repair(h: Holder, s: Heap<unknown>, counted: Set<B.Node>): B.Statement | null {
		const mark = (x: Holder): boolean => {
			const loop = x.step.startsWith('e:') ? this.loops.get(x.step) : undefined;
			if (loop) counted.add(loop);
			return !!loop;
		};
		if (mark(h)) return null;
		const place = this.read(h, s);
		if (!place) return null;
		for (const [other, v] of s.holders()) {
			const key = keyOf(other);
			if (!v.size || key === keyOf(h) || s.stale.get(key)?.size || !s.isSame(h, other)) continue;
			if (mark(other)) continue;
			const from = this.read(other, s);
			if (!from) continue;
			if (place.type === 'CallExpression') {
				const { object } = place.callee as B.MemberExpression;
				return run(
					callExpression(member(object, 'set'), [place.arguments[0] as B.Expression, from]),
				);
			}
			if (place.type === 'ThisExpression') return null;
			return run(store(place as B.LVal, from));
		}
		return null;
	}

	/** `b.items` for `b.getItems()`, where the array that a call gives is held. */
	instead(
		target: B.Node,
		s: Heap<unknown>,
		changed: Value,
	): { target: B.Expression; path: B.Expression } | null {
		const [node, ...more] = changed;
		if (!node || more.length || !/^(?:Optional)?(?:Call|Member)Expression$/.test(target.type))
			return null;
		const path = this.object(node, s, 0);
		return path && { target: target as B.Expression, path };
	}

	/** A holder as the diagnostic names it. */
	describe(h: Holder, s?: Heap<unknown>): string {
		const e = s ? this.read(h, s) : null;
		const shown = e && this.source(e);
		if (shown) return shown;
		if (h.node === null) return this.model.bindingOf(h.step)?.name ?? 'another variable';
		return h.step.startsWith('k:') && !/^k:\d+$/.test(h.step)
			? `.${h.step.slice(2)}`
			: 'an item of another array';
	}

	private source(e: B.Node): string | null {
		switch (e.type) {
			case 'Identifier':
				return e.name;
			case 'ThisExpression':
				return 'this';
			case 'StringLiteral':
				return `'${e.value}'`;
			case 'NumericLiteral':
				return String(e.value);
			case 'MemberExpression': {
				const [o, k] = [this.source(e.object), this.source(e.property)];
				return o && k && (e.computed ? `${o}[${k}]` : `${o}.${k}`);
			}
			default:
				return null;
		}
	}
}
