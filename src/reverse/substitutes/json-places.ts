// Stores into arrays that VBA reads as copies: one inside a parsed JSON value, in a Dictionary or in
// a field of another object. `JsonStore` changes the copy and puts it back where it came from.
import type * as B from '@babel/types';
import { find, type Made } from '../desugar/rewrite';
import type { ExpressionWriter } from '../expressions';
import { fieldOf } from '../shapes';
import { stringOut } from '../syntax';
import { JSON_VALUE, listType, typeNamed, VARIANT, type VbaType } from '../types';
import { isNumber } from './numbers';

const isMember = (e: B.Node): e is B.MemberExpression => e.type === 'MemberExpression';

/** Whether an expression does more than read variables and fields. */
const acts = (e: B.Node): boolean =>
	find(e, (n): n is B.Node =>
		/^(?:Call|New|Await|Assignment|Update|Optional\w*Call)Expression$/.test(n.type),
	).length > 0;

/** An expression without the casts, assertions and parentheses around it. */
export const bare = (e: B.Node): B.Node =>
	/^(?:ParenthesizedExpression|TS(?:As|Satisfies|NonNull)Expression|TSTypeAssertion)$/.test(e.type)
		? bare((e as B.ParenthesizedExpression).expression)
		: e;

/** A store or a change that VBA would make in a copy: into an array inside a parsed JSON value. */
export class JsonPlaces {
	constructor(private readonly x: ExpressionWriter) {}

	private isJson(e: B.Node): boolean {
		return this.x.kindOf(e)?.json === true;
	}

	/** Whether a member access is a part of a parsed value. */
	isPart(e: B.Node): e is B.MemberExpression {
		return e.type === 'MemberExpression' && this.isJson(e.object);
	}

	/** What an array method gives of a parsed array: a part of the value, or another such array. */
	resultType(e: B.CallExpression): VbaType | null {
		const { callee } = e;
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (callee.property.type !== 'Identifier' || !this.isJson(callee.object)) return null;
		return /^(?:at|concat|filter|find|findLast|pop|reverse|shift|slice|sort|splice|toReversed|toSorted)$/.test(
			callee.property.name,
		)
			? JSON_VALUE
			: null;
	}

	private isRecord(e: B.Node): boolean {
		const dict = this.x.kindOf(e)?.dict;
		return this.isJson(e) || dict === 'record' || dict === 'map';
	}

	/** An expression as the place it is: `m.get(k)` of a Map is its item `m(k)`. */
	private at(from: B.Node): B.Node {
		const e = bare(from);
		if (e.type !== 'CallExpression' || !this.x.ctx.handwritten) return e;
		const { callee, arguments: args } = e;
		const [key] = args;
		if (!key || !isMember(callee) || callee.computed || callee.property.type !== 'Identifier')
			return e;
		if (callee.property.name !== 'get' || this.x.kindOf(callee.object)?.dict !== 'map') return e;
		return {
			type: 'MemberExpression',
			object: callee.object,
			property: key,
			computed: true,
			loc: e.loc,
		} as B.MemberExpression;
	}

	/**
	 * `o.list[0]`: an item of an array that a Dictionary or another object holds, which VBA reads
	 * as a copy.
	 */
	isCopied(e: B.Node): e is B.MemberExpression {
		if (!isMember(e) || this.named(e) || !this.x.ctx.handwritten) return false;
		let at = this.at(e.object);
		while (isMember(at)) {
			const { object } = at;
			if (object.type === 'ThisExpression') return this.x.probe(at).includes('.');
			if (this.isRecord(object) || this.x.classOf(object) || this.isUnknown(object)) return true;
			if (!this.x.isArray(object)) return false;
			at = this.at(object);
		}
		return false;
	}

	/** `rows[0]` where closures share `rows`, which is a field of their environment then. */
	private isShared(e: B.Node): e is B.MemberExpression {
		if (!isMember(e) || this.named(e) || !this.x.ctx.handwritten) return false;
		let at = this.at(e.object);
		while (isMember(at) && this.x.isArray(at.object)) at = this.at(at.object);
		return at.type === 'Identifier' && this.x.isArray(at) && this.x.probe(at).includes('.');
	}

	/** Whether nothing tells what a value is: an array, a Dictionary or an object of a class. */
	private isUnknown(e: B.Node): boolean {
		return this.x.types.isUnknown(e);
	}

	private isInside(e: B.MemberExpression): boolean {
		return this.isPart(e) || this.isCopied(e) || this.x.sub.unknown.takes(e);
	}

	/** `counts[word]` of a record, which is read through a function VBA cannot store to. */
	isItem(e: B.Node): e is B.MemberExpression {
		return isMember(e) && this.isRecord(e.object) && (e.computed || this.isLoose(e));
	}

	/** Whether a record may be without the field that `o.name` reads. */
	isLoose(e: B.MemberExpression | B.OptionalMemberExpression): boolean {
		const t = this.x.kindOf(e.object);
		if (!this.x.ctx.handwritten || e.property.type !== 'Identifier') return false;
		const field = t?.shape && fieldOf(t, e.computed ? null : e.property.name);
		if (field) return field.optional;
		// (Plain JavaScript reads what nothing has given the object, and that is no mistake there.)
		return t?.dict === 'record' && !e.computed && this.x.ctx.program.untyped.size > 0;
	}

	/** The key of a part as VBA text. */
	private key(e: B.MemberExpression): string {
		if (!e.computed && e.property.type === 'Identifier') return stringOut(e.property.name).text;
		return this.x.kindOf(e.object)?.dict === 'record'
			? this.nameOf(e.property)
			: this.x.text(e.property as B.Expression);
	}

	/** The key of an object, which is text in TypeScript: `o[1]` is `o["1"]`. */
	nameOf(at: B.Node): string {
		const e = bare(at) as B.Expression;
		const text = this.x.text(e);
		if (!this.x.ctx.handwritten || this.x.isString(e)) return text;
		if (e.type === 'NumericLiteral') return stringOut(String(e.value)).text;
		const t = this.x.kindOf(e);
		if (t && (isNumber(t.name) || this.x.ctx.program.enums.has(t.name.toLowerCase())))
			return `CStr(${text})`;
		return !t || t.name === 'Variant'
			? `${this.x.ctx.generated.support.call('ToText')}(${text})`
			: text;
	}

	/** Whether the key is a name, so what holds the part is a Dictionary. */
	private named(e: B.MemberExpression): boolean {
		return !e.computed || this.x.isString(e.property) || !!this.x.kindOf(e.object)?.dict;
	}

	/** `o("a")(1)`: a place a plain store reaches, as each part on the way is an object. */
	private direct(e: B.MemberExpression): string {
		const from = this.at(e.object);
		const object = this.isPart(from) ? this.direct(from) : this.x.keyed(e.object as B.Expression);
		return `${object}(${this.key(e)})`;
	}

	/** The statement that stores a value (its text and node) into a part. */
	store(e: B.MemberExpression, value: B.Expression, text: string): string {
		if (this.named(e)) return this.put(this.direct(e), value, text);
		const path = [this.key(e)];
		let at = this.at(e.object) as B.Expression;
		while (
			at.type === 'MemberExpression' &&
			(this.isRecord(at.object) || this.x.isArray(at.object) || this.isUnknown(at.object))
		) {
			path.unshift(this.key(at));
			at = this.at(at.object) as B.Expression;
		}
		const call = this.x.ctx.generated.support.call('JsonStore');
		const target = this.x.text(at);
		if (/^[A-Za-z_]\w*$/.test(target)) return `${call} ${target}, ${text}, ${path.join(', ')}`;
		// A field is no variable VBA can change through a procedure: a copy is, and goes back.
		const copy = this.x.temp('parsed', VARIANT);
		this.x.before(() => {
			this.x.st.emit(this.x.store(copy, at, target, VARIANT));
			this.x.st.emit(`${call} ${copy}, ${text}, ${path.join(', ')}`);
		});
		const isField = isMember(at) || (at.type === 'Identifier' && target.includes('.'));
		if (!isField) return '';
		const { unknown } = this.x.sub;
		const back = unknown.takes(at) ? unknown.store(at, copy) : `${target} = ${copy}`;
		return `If Not IsObject(${copy}) Then ${back}`;
	}

	/** Stores a changed copy of an array back where it came from; null when a plain store does it. */
	putBack(place: B.Expression, array: B.Expression, text: string): string | null {
		const e = this.at(place);
		const member = isMember(e) && this.isRecord(e.object) ? e : null;
		const open = isMember(e) && e.computed && (e as Made).read ? e : null;
		if (this.x.sub.unknown.takes(e)) return this.x.sub.unknown.store(e, text);
		if (this.isPart(e) || this.isCopied(e) || this.isShared(e)) return this.store(e, array, text);
		if (member) return this.put(this.direct(member), array, text);
		// (`this.events[name]` is read through a function, as nothing tells what `events` is.)
		return open && this.x.sub.unknown.put(open, text);
	}

	/** The statements that store a changed array back where it was read; none for a new array. */
	returned(place: B.Expression, items: string): string[] {
		const at = this.at(place);
		if (at.type !== 'Identifier' && !isMember(at)) return [];
		const back = this.putBack(place, this.x.alias(items, listType()), items);
		return [back ?? `${this.x.text(place)} = ${items}`];
	}

	/** `rows.at(-1)` as the item it is, `rows[rows.length - 1]`, when that can be stored into. */
	private lastItem(e: B.Node): B.Node {
		if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return e;
		const { object, property } = e.callee;
		const [key] = e.arguments;
		if (property.type !== 'Identifier' || property.name !== 'at' || !key) return e;
		const kind = this.x.kindOf(object);
		if (acts(this.at(object)) || !(kind?.list || kind?.array)) return e;
		const item = (index: B.Node): B.Node =>
			({ type: 'MemberExpression', object, property: index, computed: true, loc: e.loc }) as B.Node;
		if (key.type === 'NumericLiteral') return item(key);
		if (key.type !== 'UnaryExpression' || key.operator !== '-') return e;
		return item({
			type: 'BinaryExpression',
			operator: '-',
			left: {
				type: 'MemberExpression',
				object,
				property: { type: 'Identifier', name: 'length' },
				computed: false,
			},
			right: key.argument,
			loc: e.loc,
		} as B.Node);
	}

	/** A place whose calls run once: what it reads and what it stores to are the same item. */
	settled(place: B.Node): B.Node {
		if (!this.x.ctx.handwritten) return place;
		const e = this.lastItem(bare(place));
		if (isMember(e)) {
			const object = this.settled(e.object) as B.Expression;
			const property = e.computed ? this.held(e.property as B.Expression) : e.property;
			// What is changed is there: `rows[1]?.push(x)` is asked before.
			const isFirm = !(e as Made).loose;
			if (isFirm && object === e.object && property === e.property)
				return e === bare(place) ? place : e;
			return { ...e, object, property, loose: false } as B.MemberExpression;
		}
		if (e.type !== 'CallExpression') return place;
		const at = this.at(e);
		if (!isMember(at) || e.callee.type !== 'MemberExpression') {
			const t = this.x.kindOf(e);
			// (`m.get(k)` of what may be a Map: the changed list goes back to it.)
			const { callee: c } = e;
			const isGet =
				c.type === 'MemberExpression' && !c.computed && (c.property as B.Identifier).name === 'get';
			if (isGet && e.arguments.length === 1 && this.x.types.isUnknown(c.object)) {
				const object = this.settled(c.object) as B.Expression;
				const key = this.held(e.arguments[0] as B.Expression);
				if (object === c.object && key === e.arguments[0]) return place;
				return { ...e, callee: { ...c, object }, arguments: [key] } as B.CallExpression;
			}
			const isObject = !!t?.dict || !!this.x.classOf(e) || this.x.types.isUnknown(e);
			return isObject ? this.held(e) : place;
		}
		const object = this.settled(at.object) as B.Expression;
		const key = this.held(at.property as B.Expression);
		if (object === at.object && key === at.property) return place;
		return { ...e, callee: { ...e.callee, object }, arguments: [key] } as B.CallExpression;
	}

	/** An expression as it is, or a temporary with its value when it calls something. */
	private held(e: B.Expression): B.Expression {
		if (!acts(e)) return e;
		const type = this.x.kindOf(e);
		const t = this.x.temp('place', type);
		this.x.before(() => this.x.st.emit(this.x.store(t, e, this.x.text(e), type)));
		return this.x.alias(t, type);
	}

	/** `o.list.length = n`: the first items of the array, stored back. */
	private shortened(size: B.Expression, array: B.Expression): string {
		const from = this.x.text(array);
		let items = 'Array()';
		if (size.type !== 'NumericLiteral' || size.value !== 0) {
			const resize = `${this.x.ctx.generated.support.call('ArrayResize')} `;
			if (/^[A-Za-z_]\w*$/.test(from)) return `${resize}${from}, ${this.x.text(size)}`;
			items = this.x.temp('items', listType());
			const length = this.x.text(size);
			this.x.before(() => {
				this.x.st.emit(`${items} = ${from}`);
				this.x.st.emit(`${resize}${items}, ${length}`);
			});
		}
		const back = this.putBack(array, this.x.alias(items, listType()), items);
		return back ?? `${from} = ${items}`;
	}

	private put(place: string, value: B.Expression, text: string): string {
		// What an operator gives is no object.
		if (value.type === 'BinaryExpression') return `${place} = ${text}`;
		return this.x.store(place, value, text);
	}

	/** `p.n = v`, `p.list[0] += v`; null for another target or operator. */
	assignment(e: B.AssignmentExpression): string | null {
		if (!isMember(e.left) || /^(?:\?\?|\|\||&&)=$/.test(e.operator)) return null;
		if (this.setsLength(e.left) && e.operator === '=')
			return this.shortened(e.right, this.settled(e.left.object) as B.Expression);
		if (e.operator !== '=') e = { ...e, left: this.settled(e.left) as B.MemberExpression };
		if (!isMember(e.left)) return null;
		const item =
			e.operator === '=' ? !e.left.computed && this.isLoose(e.left) : this.isItem(e.left);
		const isLength = e.operator !== '=' && this.setsLength(e.left);
		if (!item && !isLength && !this.isInside(e.left)) return null;

		const value =
			e.operator === '='
				? e.right
				: ({
						type: 'BinaryExpression',
						operator: e.operator.slice(0, -1),
						left: e.left,
						right: e.right,
						loc: e.loc,
					} as B.BinaryExpression);
		if (isLength) return this.shortened(value, e.left.object);
		return this.putBack(e.left, value, this.x.text(value));
	}

	/** Whether a store sets the length of an array. */
	private setsLength(e: B.MemberExpression): boolean {
		if (e.computed || e.property.type !== 'Identifier' || e.property.name !== 'length')
			return false;
		const t = this.x.kindOf(e.object);
		if (t?.list || t?.json) return true;
		// (Nobody sets the length of anything else, whatever keys JSON may bring.)
		return this.isUnknown(e.object) && !this.x.ctx.program.keys.isWritten('length');
	}

	/** `p.n++` as a statement, or null. */
	update(at: B.UpdateExpression): string | null {
		if (!isMember(at.argument)) return null;
		const e = { ...at, argument: this.settled(at.argument) } as B.UpdateExpression;
		if (!isMember(e.argument)) return null;
		const { argument } = e as { argument: B.MemberExpression };
		const isLength = this.setsLength(argument);
		if (!isLength && !this.isInside(argument) && !this.isItem(argument)) return null;
		const next = {
			type: 'BinaryExpression',
			operator: e.operator === '++' ? '+' : '-',
			left: e.argument,
			right: this.x.kindOf(e.argument)?.big
				? { type: 'BigIntLiteral', value: '1' }
				: { type: 'NumericLiteral', value: 1 },
			loc: e.loc,
		} as B.BinaryExpression;
		if (isLength) return this.shortened(next, argument.object);
		return this.putBack(argument, this.x.alias('', typeNamed('Double')), this.x.text(next));
	}

	/** What `delete p.a` removes from, and the key. */
	removal(e: B.MemberExpression): { object: string; key: string } {
		return {
			object: this.isPart(e.object) ? this.direct(e.object) : this.x.text(e.object),
			key: this.key(e),
		};
	}
}
