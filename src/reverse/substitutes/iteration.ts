// `for ... of` and `for ... in` as VBA loops.
// - `for (const x of xs)` is `For Each x In xs` over an array, Collection or Set (a Set's keys);
//   over a Map, each item is `Array(key, value)` (`for (const [k, v] of m)` unpacks it); over a
//   string, a `For` over its characters.
// - `for (const k in o)` is `For Each k In o.Keys` over an object literal or Map (a Dictionary),
//   the public field names of a class instance (read with `CallByName`), or the indexes of an
//   array or string as text ("0", "1", ...), as TypeScript gives them.
// The loop variable is a Variant (`For Each` needs one), declared in the procedure.
import type * as B from '@babel/types';
import type { ClassOrigin } from '../desugar/class-origin';
import type { Unlisted } from '../desugar/private-names';
import type { Made } from '../desugar/rewrite';
import type { ExpressionWriter } from '../expressions';
import { fieldsAsRecord } from './class-members';
import { walkingOf } from './locked-loops';
import { listsInOrder } from './object-statics';
import type { TurnHooks } from '../loops';
import { iteratedOf } from '../shapes';
import { listable } from './shown-fields';
import { stringOut } from '../syntax';
import { arrayElement, isString, typeNamed, VARIANT, type VbaType } from '../types';

/** How a loop gets each item: the VBA loop header, and the item's text for the loop variable. */
interface Walk {
	readonly header: string;
	readonly item: string | null;
	readonly kind: 'For' | 'Do';
	/** The line each turn starts with. */
	readonly step?: string;
}

export class IterationWriter {
	constructor(private readonly x: ExpressionWriter) {}

	private get st() {
		return this.x.st;
	}

	private get support() {
		return this.x.ctx.generated.support;
	}

	forOf(s: B.ForOfStatement, label: string | null): void {
		if (s.await)
			this.x.ctx.substitute(s, 'for await is a plain For Each: VBA runs each step synchronously');
		this.loop(s, label, (element) => this.ofWalk(s.right, element));
	}

	forIn(s: B.ForInStatement, label: string | null): void {
		this.loop(s, label, (element) => this.inWalk(s, element));
	}

	/** Writes the loop: the variable, the header, the body with the variable bound. */
	private loop(
		s: B.ForOfStatement | B.ForInStatement,
		label: string | null,
		walk: (element: string) => Walk,
	): void {
		const st = this.st;
		const proc = this.x.proc;
		st.lead(s);
		proc.scoped(() => {
			const left = s.left;
			const pattern =
				left.type === 'VariableDeclaration' ? (left.declarations[0]?.id as B.LVal) : left;
			const id = pattern.type === 'Identifier' ? pattern : null;
			const known =
				id && left.type !== 'VariableDeclaration'
					? proc.lookup(id.name) !== undefined || this.x.ctx.imported.has(id.name)
					: false;
			let element: string;
			// An existing variable, also one of another module, is the loop's own (`For Each x In xs`).
			// So is a module's variable in translated code (`for (this.Row of rows)`).
			const own =
				pattern.type === 'MemberExpression' &&
				(pattern.object.type === 'ThisExpression' || this.isCellValue(pattern)) &&
				!this.x.ctx.handwritten;
			const named = (known && id) || own ? this.x.text(pattern as B.Expression) : '';
			// (For Each takes only a Variant, and empties it when the loop has ended.)
			const stores =
				!!id &&
				this.x.ctx.handwritten &&
				(!!(s as Made).keepsLast || !proc.declaredAs(named)?.startsWith('Variant'));
			const direct = !stores && /^[A-Za-z]\w*$/.test(named) ? named : null;
			if (direct) element = direct;
			else if (id && (left.type === 'VariableDeclaration' || !known)) {
				const { name, dim } = proc.localName(id.name, 'Variant');
				if (dim) st.emit(`Dim ${name} As Variant`);
				element = name;
				if (left.type === 'VariableDeclaration')
					proc.bind(id.name, {
						vbaName: name,
						type:
							s.type === 'ForInStatement'
								? typeNamed('String')
								: (this.element(s.right) ?? VARIANT),
						ref: false,
					});
			} else {
				element = proc.temp('item');
				st.emit(`Dim ${element} As Variant`);
			}
			const w = this.unlocked(s, label, element, walk(element));
			const frame = proc.loop(w.kind, label);
			const turn = this.x.sub.lambdas.env.loopTurn(s);
			const start = (): void => {
				if (w.step) st.emit(w.step);
				if (w.item !== null) st.emit(`${this.support.call('LetAny')} ${element}, ${w.item}`);
				if (!direct && (!id || (known && left.type !== 'VariableDeclaration'))) {
					const type = s.type === 'ForOfStatement' ? this.element(s.right) : typeNamed('String');
					this.assignTo(pattern, element, left.type === 'VariableDeclaration', type);
				}
				turn.start?.();
			};
			st.flush();
			st.w.line(w.header);
			this.x.ctx.comments.reached(s.loc?.start.line ?? 0);
			const hooks: TurnHooks = { start, ...(turn.end ? { end: turn.end } : {}) };
			st.loops.inside(frame, s.body, undefined, hooks);
			st.w.line(w.kind === 'For' ? 'Next' : 'Loop');
			st.loops.ended(frame);
		});
	}

	/** The walk by index of a loop that `For Each` would leave with its array locked. */
	private unlocked(
		s: B.ForOfStatement | B.ForInStatement,
		label: string | null,
		element: string,
		w: Walk,
	): Walk {
		const over = /^For Each (\w+) In (.+)$/s.exec(w.header);
		if (!over) return w;
		const [, walked = element, value = ''] = over;
		const how = walkingOf(this.x, s, label);
		const t = this.x.kindOf(s.right);
		const isArray = !!t?.list || !!t?.array;
		if (how === 'each' || (how === 'live' && !isArray)) return w;
		this.x.ctx.substitute(
			s,
			'The loop walks the array by its index: For Each would keep the array locked (error 10)',
		);
		const i = this.counter();
		const read = (items: string): string =>
			w.item === null
				? `${items}(${i})`
				: w.item.replace(new RegExp(`\\b${walked}\\b`, 'g'), () => `${items}(${i})`);
		if (how === 'live') {
			this.st.emit(`${i} = -1`);
			return {
				header: `Do While ${i} < ${this.support.call('ArrayLength')}(${value}) - 1`,
				item: read(value),
				kind: 'Do',
				step: `${i} = ${i} + 1`,
			};
		}
		const items = this.x.proc.temp('items');
		this.st.emit(`Dim ${items} As Variant`);
		const known = isArray || /\.Keys$|^Array\(/.test(value);
		this.st.emit(`${items} = ${known ? value : `${this.support.call('ItemsOf')}(${value})`}`);
		return {
			header: `For ${i} = LBound(${items}) To UBound(${items})`,
			item: read(items),
			kind: 'For',
		};
	}

	/** What `for ... of` gives of a value: an item, a pair of a Map or a value of a Set. */
	private element(right: B.Expression): VbaType | null {
		const t = this.x.kindOf(this.x.sub.inside.inside(right));
		return t?.dict && this.x.ctx.handwritten ? iteratedOf(t) : arrayElement(t);
	}

	/** `item.value` of a variable declared As New, or of a ByRef parameter. */
	private isCellValue({ object, property }: B.MemberExpression): boolean {
		return (
			object.type === 'Identifier' &&
			property.type === 'Identifier' &&
			property.name === 'value' &&
			this.x.proc.lookup(object.name)?.ref === true
		);
	}

	/** Stores the item in the loop's target: a pattern to unpack, or an existing variable. */
	private assignTo(
		pattern: B.LVal,
		element: string,
		declared: boolean,
		type: VbaType | null = null,
	): void {
		if (pattern.type === 'Identifier') {
			const target = this.x.text(pattern);
			this.st.emit(
				this.x.store(target, { type: 'Identifier', name: element } as B.Identifier, element, null),
			);
			return;
		}
		if (pattern.type === 'ObjectPattern' || pattern.type === 'ArrayPattern') {
			this.x.sub.destructure.unpack(pattern, element, type ?? VARIANT, declared);
			return;
		}
		this.st.emit(this.x.store(this.x.text(pattern as B.Expression), pattern, element, null));
	}

	/** How `for ... of` walks a value. */
	private ofWalk(right: B.Expression, element: string): Walk {
		// `each(c)` and `each(c, [x])`: the optional previous item is not VBA syntax.
		if (right.type === 'CallExpression' && this.x.calls.helperName(right.callee) === 'each')
			right = right.arguments[0] as B.Expression;
		right = this.x.sub.inside.inside(right);
		const t = this.x.kindOf(right);
		const value = this.x.sub.regexps.items(right) ?? this.x.text(right);
		if (t?.dict === 'map' && !t.array) {
			this.x.ctx.substitute(right, 'A Map is walked by its keys; each item is Array(key, value)');
			const k = this.keyTemp();
			const m = this.once(value, t, right);
			return { header: `For Each ${k} In ${m}.Keys`, item: `Array(${k}, ${m}(${k}))`, kind: 'For' };
		}
		if (t?.dict && !t.array && !t.list)
			return { header: `For Each ${element} In ${value}.Keys`, item: null, kind: 'For' };
		if (isString(t) && !t?.list && !t?.array) {
			const letters = this.support.call('StrLetters');
			return { header: `For Each ${element} In ${letters}(${value})`, item: null, kind: 'For' };
		}
		const items = this.x.sub.unknown.walked(right, value);
		return { header: `For Each ${element} In ${items}`, item: null, kind: 'For' };
	}

	/** How `for ... in` walks a value's keys. */
	private inWalk(s: B.ForInStatement, element: string): Walk {
		const right = s.right;
		const t = this.x.kindOf(right);
		const value = this.x.text(right);
		const cls = this.x.classOf(right);
		if (t?.dict) {
			this.x.ctx.substitute(
				s,
				"for ... in over an object or Map is For Each over the Dictionary's Keys",
			);
			const keys = listsInOrder(this.x, t)
				? `${this.support.call('KeysInOrder')}(${value})`
				: `${value}.Keys`;
			return { header: `For Each ${element} In ${keys}`, item: null, kind: 'For' };
		}
		if (cls) {
			const known = this.isWhole(cls.name) ? null : fieldsAsRecord(this.x, right, true);
			if (known !== null) {
				this.x.ctx.substitute(s, 'for ... in over a class instance walks the names of its fields');
				return { header: `For Each ${element} In ${known}.Keys`, item: null, kind: 'For' };
			}
			const fields = [...cls.members.values()]
				.filter((m) => m.kind === 'field')
				.map((m) => stringOut(m.name).text);
			this.x.ctx.substitute(
				s,
				'for ... in over a class instance walks the names of its fields, written out (read them with CallByName)',
			);
			return {
				header: `For Each ${element} In Array(${fields.join(', ')})`,
				item: null,
				kind: 'For',
			};
		}
		if (t?.list || t?.array || (isString(t) && !t?.list)) {
			const i = this.counter();
			const a = this.once(value, t, right);
			this.x.ctx.substitute(
				s,
				'for ... in over an array or string is a For over its indexes, given as text as TypeScript gives them',
			);
			const [lo, hi] = isString(t) ? ['0', `Len(${a}) - 1`] : [`LBound(${a})`, `UBound(${a})`];
			return { header: `For ${i} = ${lo} To ${hi}`, item: `CStr(${i})`, kind: 'For' };
		}
		this.x.ctx.substitute(
			s,
			"for ... in over a value of unknown type walks TsSupport.KeysOf: a Dictionary's keys or an array's indexes",
		);
		return {
			header: `For Each ${element} In ${this.support.call('KeysOf')}(${listable(this.x.ctx, value)})`,
			item: null,
			kind: 'For',
		};
	}

	/** Whether each object of a class has the fields that it declares, and no others. */
	private isWhole(name: string): boolean {
		const { program } = this.x.ctx;
		const d = program.classDeclaration(name);
		if (!d || (d.body as ClassOrigin).others) return false;
		if (d.body.body.some((m) => (m as Unlisted).unlisted || (m as Unlisted).added)) return false;
		return !program.isBase(name);
	}

	private counter(): string {
		const i = this.x.proc.temp('i');
		this.st.emit(`Dim ${i} As Long`);
		return i;
	}

	private keyTemp(): string {
		const k = this.x.proc.temp('key');
		this.st.emit(`Dim ${k} As Variant`);
		return k;
	}

	/** A value walked more than once: a variable as it is, else a temporary holding it. */
	private once(value: string, t: VbaType | null, from: B.Expression): string {
		if (this.x.isVariable(from, value)) return value;
		const v = this.x.proc.temp('items');
		this.st.emit(
			`Dim ${v} As ${t?.dict ? 'Object' : isString(t) && !t?.list ? 'String' : 'Variant'}`,
		);
		this.st.emit(`${t?.dict ? 'Set ' : ''}${v} = ${value}`);
		return v;
	}
}
