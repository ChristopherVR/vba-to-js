// Array methods that take a callback, as loops: `xs.map(f)`, `filter`, `forEach`, `reduce`,
// `some`, `every`, `find`, `findIndex` and `sort` walk the array with a `For` over
// `LBound..UBound`, calling the callback in place (invoke.ts) for each item; the value is a
// temporary the loop fills. A Map's or Set's `forEach` walks the Dictionary's keys. An
// immediately invoked function is its body written in place once.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, type Out } from '../syntax';
import { find, isFunction } from '../desugar/rewrite';
import { isStructured, maybe, part } from '../shapes';
import { arrayElement, BIGINT, listType, typeNamed, VARIANT, type VbaType } from '../types';
import { CALLBACK_METHODS, type InlineFunction } from './inline-callbacks';
import { callbackOf, InlineCallback, type Callback } from './invoke';

const LONG = typeNamed('Long');
const BOOLEAN = typeNamed('Boolean');

/** An array method with a callback; `keys` where an unknown value may be a Map. */
interface Method {
	readonly name: string;
	readonly subject: B.Expression;
	readonly fn: B.Node;
	readonly keys?: B.Expression | undefined;
}

/** Whether `reduce` goes down a path, `(at, key) => at?.[key]`: what it finds may be anything. */
function stepsInside(fn: B.Node | undefined): boolean {
	if (!fn || !isFunction(fn) || fn.params[0]?.type !== 'Identifier') return false;
	const { name } = fn.params[0];
	const isStep = (e: B.Node | null | undefined): boolean => {
		switch (e?.type) {
			case 'ConditionalExpression':
				return isStep(e.consequent) || isStep(e.alternate);
			case 'LogicalExpression':
				return isStep(e.left) || isStep(e.right);
			case 'MemberExpression':
			case 'OptionalMemberExpression':
				return e.computed && e.object.type === 'Identifier' && e.object.name === name;
			default:
				return false;
		}
	};
	if (fn.body.type !== 'BlockStatement') return isStep(fn.body);
	return find(
		fn.body,
		(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
		(n) => !isFunction(n),
	).some((r) => isStep(r.argument));
}

/** `list.forEach(...)`, which gives nothing. */
const isForEach = ({ callee: c }: B.CallExpression): boolean =>
	c.type === 'MemberExpression' &&
	!c.computed &&
	c.property.type === 'Identifier' &&
	c.property.name === 'forEach';

export class CallbackWriter {
	constructor(private readonly x: ExpressionWriter) {}

	private get st() {
		return this.x.st;
	}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** The method a call names, when it is an array method with a callback this writer handles. */
	private method(e: B.CallExpression): Method | null {
		const c = e.callee;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		const name = c.property.name;
		if (name === 'from' && isGlobalArray(c.object, this.x)) return this.arrayFrom(e);
		const fn = e.arguments[0];
		if (!CALLBACK_METHODS.has(name)) return null;
		if (!fn && name !== 'sort') return null;
		if (fn && fn.type === 'SpreadElement') return null;
		const t = this.x.kindOf(c.object);
		if (t?.dict) return name === 'forEach' ? { name, subject: c.object, fn: fn as B.Node } : null;
		if (c.object.type === 'ThisExpression' || this.x.classOf(c.object)) return null;
		if (!this.x.ctx.handwritten && !t?.list && !t?.array) return null;
		if (name === 'forEach' && this.x.types.isUnknown(c.object)) {
			const { unknown } = this.x.sub;
			const hasKey = !isFunction(fn as B.Node) || (fn as B.Function).params.length > 1;
			const from = hasKey ? this.held(c.object) : c.object;
			const keys = hasKey ? this.x.alias(unknown.places(from), listType(VARIANT)) : undefined;
			const subject = this.x.alias(unknown.values(from), listType(VARIANT));
			return { name, subject, fn: fn as B.Node, keys };
		}
		return { name, subject: c.object, fn: fn as B.Node };
	}

	/** The function of `Array.from(source, fn)`. */
	private mappedFrom(e: B.CallExpression): B.Node | null {
		const { callee: c } = e;
		const [source, fn] = e.arguments;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		if (c.property.name !== 'from' || !isGlobalArray(c.object, this.x)) return null;
		return source && fn && source.type !== 'SpreadElement' && fn.type !== 'SpreadElement'
			? fn
			: null;
	}

	/** `Array.from(source, fn)`: the source as an array, mapped with `fn`. */
	private arrayFrom(
		e: B.CallExpression,
	): { name: string; subject: B.Expression; fn: B.Node } | null {
		const [source] = e.arguments;
		const fn = this.mappedFrom(e);
		if (!fn) return null;
		const array = this.x.sub.library.arrayFrom(source as B.Expression);
		if (!array) return null;
		return { name: 'map', subject: this.x.alias(array.text, listType(VARIANT)), fn };
	}

	call(e: B.CallExpression): Out | null {
		const m = this.method(e);
		if (!m) return null;
		return this.write(e, m, true);
	}

	callStatement(e: B.CallExpression): string[] | null {
		const m = this.method(e);
		if (!m) return null;
		this.write(e, m, false);
		return [];
	}

	resultType(e: B.CallExpression): VbaType | null {
		// (`method` writes the source of `Array.from`, and what it needs ahead of the statement.)
		const from = this.mappedFrom(e);
		if (from) return listType(this.gives(from, VARIANT));
		const m = isForEach(e) ? null : this.method(e);
		if (!m) return null;
		const t = this.x.kindOf(m.subject);
		switch (m.name) {
			case 'map':
				return listType(this.gives(m.fn, arrayElement(t)));
			case 'filter':
			case 'sort':
				return t ?? listType(VARIANT);
			// `reduce(..., 0)` gives a number, as TypeScript has it, and an object one like the first.
			case 'reduce':
			case 'reduceRight': {
				const [, first] = e.arguments;
				if (first?.type === 'NumericLiteral') return typeNamed('Double');
				if (!this.x.ctx.handwritten) return null;
				if (!e.typeParameters && stepsInside(m.fn)) return null;
				const said = this.x.ctx.program.statics.of(e);
				// `reduce<unknown>(...)` says that nothing is known.
				const result = said ?? (first && !e.typeParameters ? this.x.kindOf(first) : null);
				return isStructured(result) ? result : null;
			}
			case 'some':
			case 'every':
				return BOOLEAN;
			case 'findIndex':
			case 'findLastIndex':
				return LONG;
			case 'find':
			case 'findLast': {
				// Undefined when there is none, which only a Variant (or an Object) holds.
				const item = t?.list && part(t.list);
				return item && (item.object || item.dict || item.list) ? maybe(item) : null;
			}
			default:
				return null;
		}
	}

	/** What a callback gives: `(x) => x * 2n` BigInts, `(x) => ({ x })` objects, or anything. */
	private gives(fn: B.Node | undefined, item: VbaType | null): VbaType {
		if (this.givesBigInts(fn, item)) return BIGINT;
		if (!fn || !this.x.ctx.handwritten) return VARIANT;
		const { statics } = this.x.ctx.program;
		const t = isFunction(fn) ? statics.result(fn) : statics.of(fn)?.returns?.();
		return isStructured(t) ? t : VARIANT;
	}

	/** Whether `(x) => x * 2n` gives BigInts, which other array methods must know. */
	private givesBigInts(fn: B.Node | undefined, item: VbaType | null): boolean {
		if (fn?.type !== 'ArrowFunctionExpression' || fn.body.type === 'BlockStatement') return false;
		const [p] = fn.params;
		let big = false;
		this.x.proc.scoped(() => {
			if (p?.type === 'Identifier')
				this.x.proc.bind(p.name, { vbaName: p.name, type: item ?? VARIANT, ref: false });
			big = this.x.kindOf(fn.body)?.big === true;
		});
		return big;
	}

	private write(e: B.CallExpression, m: Method, value: boolean): Out {
		this.x.ctx.substitute(
			e,
			m.name === 'sort'
				? 'sort is an insertion sort written in place (stable, as in TypeScript)'
				: `${m.name} is a loop over the array, with the callback written in place`,
		);
		let out: Out = atom('Empty');
		this.x.before(() => {
			const t = this.x.kindOf(m.subject);
			if (t?.dict) return this.dictionaryForEach(m.subject, m.fn, t.dict === 'set');
			const item = arrayElement(t);
			const parameters =
				m.name === 'sort'
					? [item, item]
					: m.name === 'reduce' || m.name === 'reduceRight'
						? [this.resultType(e), item, LONG, t]
						: [item, m.keys ? VARIANT : LONG, t];
			const callback = m.fn ? callbackOf(this.x, m.fn, parameters) : null;
			const array = m.name === 'sort' ? this.writable(m.subject) : this.once(m.subject);
			const keys = m.keys ? this.once(m.keys) : undefined;
			const init = e.arguments[1] as B.Expression | undefined;
			out = this.loop(m.name, array, callback, init, value, keys);
		});
		return out;
	}

	/** A value of no known type that is read twice: a variable, unless it is one. */
	private held(e: B.Expression): B.Expression {
		const text = this.x.text(e);
		if (this.x.isVariable(e, text)) return e;
		const t = this.x.temp('items', VARIANT);
		this.st.emit(`${this.support.call('LetAny')} ${t}, ${text}`);
		return this.x.alias(t, VARIANT);
	}

	/** The array as a variable it can be read from (a temporary unless it is one). */
	private once(e: B.Expression): string {
		const text = this.x.text(e);
		if (this.x.isVariable(e, text)) return text;
		const type = this.x.kindOf(e);
		const t = this.x.temp('items', type?.dict ? type : null);
		this.st.emit(`${type?.dict ? 'Set ' : ''}${t} = ${text}`);
		return t;
	}

	/** The array as a variable sort can write to: a field or item is copied out and back. */
	private writable(at: B.Expression): string {
		const { json } = this.x.sub.collections;
		const e = json.settled(at) as B.Expression;
		const text = this.x.text(e);
		const origin = this.x.origin(e);
		if (origin) this.after.push(...json.returned(origin, text));
		if (this.x.isVariable(e, text)) return text;
		const t = this.x.temp('items', null);
		this.st.emit(`${t} = ${text}`);
		// Only what can be stored to gets the sorted array back; a computed array is the result.
		this.after.push(...json.returned(e, t));
		return t;
	}

	private after: string[] = [];

	/** The loop of one method; returns the value. */
	private loop(
		name: string,
		a: string,
		f: Callback | null,
		init: B.Expression | undefined,
		value: boolean,
		keys?: string,
	): Out {
		const st = this.st;
		const i = this.x.temp('i', LONG);
		const item = `${a}(${i})`;
		const index = keys ? `${keys}(${i})` : `${i} - LBound(${a})`;
		const v = f && name !== 'forEach' ? this.x.temp('result', f.resultType) : null;
		// `findLast` and `reduceRight` start at the end.
		const isBackward = name.startsWith('findLast') || name === 'reduceRight';
		const start = isBackward ? `UBound(${a})` : `LBound(${a})`;
		const end = isBackward ? `LBound(${a}) Step -1` : `UBound(${a})`;
		const each = (body: () => void, from = start): void => {
			st.emit(`For ${i} = ${from} To ${end}`);
			st.nested(() => {
				body();
				st.flush();
			});
			st.w.line('Next');
		};
		const call = (fn: Callback, args: string[], into: string | null): void =>
			fn.call(fn.takesArray ? [...args, a] : args, into);
		let out: Out = atom('Empty');
		switch (name) {
			case 'forEach':
				each(() => call(f as Callback, [item, index], null));
				break;
			case 'map': {
				const r = this.x.temp('mapped', listType(VARIANT));
				st.emit(
					`${r} = ${this.support.call('NewArray')}(${this.support.call('ArrayLength')}(${a}))`,
				);
				each(() => {
					call(f as Callback, [item, index], v);
					st.emit(
						this.x.store(`${r}(${index})`, ident(v as string), v as string, f?.resultType ?? null),
					);
				});
				out = atom(r);
				break;
			}
			case 'filter': {
				const r = this.x.temp('kept', listType(VARIANT));
				st.emit(`${r} = Array()`);
				each(() => {
					call(f as Callback, [item, index], v);
					st.emit(
						`If ${this.truthy(v as string, f)} Then ${this.support.call('ArrayPush')} ${r}, ${item}`,
					);
				});
				out = atom(r);
				break;
			}
			case 'reduce':
			case 'reduceRight': {
				const acc = v as string;
				let from = start;
				if (init) st.emit(this.x.store(acc, init, this.x.text(init)));
				else {
					st.emit(`${this.support.call('LetAny')} ${acc}, ${a}(${start})`);
					from = `${start} ${isBackward ? '-' : '+'} 1`;
				}
				each(() => call(f as Callback, [acc, item, index], acc), from);
				out = atom(acc);
				break;
			}
			case 'some':
			case 'every': {
				const r = this.x.temp(name === 'some' ? 'found' : 'all', BOOLEAN);
				const some = name === 'some';
				st.emit(`${r} = ${some ? 'False' : 'True'}`);
				each(() => {
					call(f as Callback, [item, index], v);
					const test = this.truthy(v as string, f);
					st.emit(`If ${some ? test : `Not ${test}`} Then`);
					st.nested(() => {
						st.emit(`${r} = ${some ? 'True' : 'False'}`);
						st.emit('Exit For');
					});
					st.w.line('End If');
				});
				out = atom(r);
				break;
			}
			case 'find':
			case 'findIndex':
			case 'findLast':
			case 'findLastIndex': {
				const isItem = name === 'find' || name === 'findLast';
				const r = this.x.temp(isItem ? 'found' : 'position', isItem ? null : LONG);
				st.emit(isItem ? `${r} = Empty` : `${r} = -1`);
				each(() => {
					call(f as Callback, [item, index], v);
					st.emit(`If ${this.truthy(v as string, f)} Then`);
					st.nested(() => {
						st.emit(isItem ? `${this.support.call('LetAny')} ${r}, ${item}` : `${r} = ${index}`);
						st.emit('Exit For');
					});
					st.w.line('End If');
				});
				out = atom(r);
				break;
			}
			case 'sort':
				this.sort(a, f, v, i);
				out = atom(a);
				break;
		}
		for (const l of this.after) st.emit(l);
		this.after = [];
		void value;
		return out;
	}

	/** `If` test of a callback's result: the Boolean itself, else TypeScript's truthiness. */
	private truthy(v: string, f: Callback | null): string {
		return f?.resultType?.name === 'Boolean' ? v : `${this.support.call('IsTruthy')}(${v})`;
	}

	/** A stable insertion sort; the comparator (or string order, as TypeScript's default) decides. */
	private sort(a: string, f: Callback | null, v: string | null, i: string): void {
		const st = this.st;
		const j = this.x.temp('j', LONG);
		const cur = this.x.temp('current', null);
		const letAny = this.support.call('LetAny');
		st.emit(`For ${i} = LBound(${a}) + 1 To UBound(${a})`);
		st.nested(() => {
			st.emit(`${letAny} ${cur}, ${a}(${i})`);
			st.emit(`${j} = ${i} - 1`);
			st.emit(`Do While ${j} >= LBound(${a})`);
			st.nested(() => {
				if (f && v) {
					f.call([`${a}(${j})`, cur], v);
					st.emit(`If ${v} <= 0 Then Exit Do`);
				} else st.emit(`If CStr(${a}(${j})) <= CStr(${cur}) Then Exit Do`);
				st.emit(`${letAny} ${a}(${j} + 1), ${a}(${j})`);
				st.emit(`${j} = ${j} - 1`);
			});
			st.w.line('Loop');
			st.emit(`${letAny} ${a}(${j} + 1), ${cur}`);
		});
		st.w.line('Next');
	}

	/** `m.forEach((v, k) => ...)` over a Map (value, key) or a Set (value, value). */
	private dictionaryForEach(subject: B.Expression, fn: B.Node, isSet: boolean): void {
		const st = this.st;
		const d = this.once(subject);
		const k = this.x.temp('key', null);
		const { shape } = this.x.kindOf(subject) ?? {};
		const key = shape?.key?.() ?? null;
		const f = callbackOf(this.x, fn, [isSet ? key : (shape?.item?.() ?? null), key]);
		// An error that a catch around a loop takes would leave the keys locked.
		const { traps, loops } = this.x.proc;
		const locked = this.x.ctx.handwritten && traps.length > 0 && loops.length > 0;
		const keys = locked ? this.x.temp('keys', null) : '';
		const i = locked ? this.x.temp('i', LONG) : '';
		if (locked) st.emit(`${keys} = ${d}.Keys`);
		st.emit(
			locked ? `For ${i} = LBound(${keys}) To UBound(${keys})` : `For Each ${k} In ${d}.Keys`,
		);
		st.nested(() => {
			if (locked) st.emit(`${this.support.call('LetAny')} ${k}, ${keys}(${i})`);
			f.call(isSet ? [k, k] : [`${d}(${k})`, k], null);
			st.flush();
		});
		st.w.line('Next');
	}

	/** An immediately invoked function: its body written here once. */
	immediate(e: B.CallExpression, fn: InlineFunction, value: boolean): Out {
		this.x.ctx.substitute(e, 'A function called where it is made is its body, written in place');
		// A parameter that gets nothing here is undefined, which a typed variable cannot be.
		for (const p of fn.params.slice(e.arguments.length))
			if (p.type === 'Identifier' && p.optional) p.typeAnnotation = null;
		const f = new InlineCallback(this.x, fn, []);
		const args = e.arguments.map((a) => this.x.text(a as B.Expression));
		const r = value ? this.x.temp('result', f.resultType) : null;
		this.x.before(() => f.call(args, r));
		return atom(r ?? 'Empty');
	}
}

const ident = (name: string): B.Identifier => ({ type: 'Identifier', name }) as B.Identifier;

/** Whether an expression is the global `Array` (not a variable of that name). */
const isGlobalArray = (o: B.Node, x: ExpressionWriter): boolean =>
	o.type === 'Identifier' && o.name === 'Array' && !x.proc.lookup('Array');
