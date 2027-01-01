// Array methods (without callbacks; see callbacks.ts) as the support module's array procedures.
// A hand-written TypeScript array is a Variant holding a 0-based array (`Array(1, 2)`), so
// `xs.push(x)` is `TsSupport.ArrayPush xs, x`, which grows it with `ReDim Preserve`. A procedure
// that changes the array takes it ByRef; an array in a field or a Dictionary item cannot be
// passed ByRef (VBA would pass a copy), so it is copied to a temporary and stored back.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, PREC, type Out } from '../syntax';
import { maybe } from '../shapes';
import { listType, typeNamed, VARIANT, type VbaType } from '../types';
import { bare } from './json-places';
import { isNumber } from './numbers';

const LONG = typeNamed('Long');
const BOOLEAN = typeNamed('Boolean');
const STRING = typeNamed('String');

/** Methods that change the array they are called on. */
const MUTATING = new Set(['push', 'pop', 'shift', 'unshift', 'reverse', 'splice', 'fill']);

/** Method names only arrays have (a receiver of unknown type with one is taken as an array). */
export const ARRAY_ONLY = new Set([...MUTATING, 'join']);

/** The support procedure of each mutating method: it changes the array (ByRef) and gives the value. */
const PROCEDURE_OF: Readonly<Record<string, string>> = {
	push: 'ArrayPush',
	pop: 'ArrayPop',
	shift: 'ArrayShift',
	unshift: 'ArrayUnshift',
	splice: 'ArraySplice',
	fill: 'ArrayFill',
	reverse: 'ArrayReverse',
};

export class ArrayMethods {
	constructor(private readonly x: ExpressionWriter) {}

	private get support() {
		return this.x.ctx.generated.support;
	}

	resultType(name: string, receiver: VbaType | null): VbaType | null {
		switch (name) {
			case 'push':
			case 'unshift':
			case 'indexOf':
			case 'lastIndexOf':
				return LONG;
			case 'includes':
				return BOOLEAN;
			case 'join':
				return STRING;
			case 'keys':
				return listType(LONG);
			case 'entries':
				return listType();
			case 'values':
			case 'slice':
			case 'concat':
			case 'reverse':
			case 'splice':
			case 'fill':
				return receiver?.list ? receiver : listType();
			case 'at':
			case 'pop':
			case 'shift': {
				// Nothing is left of an empty array: undefined, which no String, Double or object holds.
				const item = receiver?.list;
				if (!item || item.name === 'Variant') return null;
				if (item.object) return maybe(item);
				return item.list || item.array ? item : { ...item, missing: true };
			}
			default:
				return null;
		}
	}

	/** The items as one text. `Join` writes only text and numbers as TypeScript does. */
	private join(subject: B.Node, items: string, separator: string): Out {
		const item = this.x.kindOf(subject)?.list;
		const plain = item && !item.object && !item.list && !item.array && !item.missing && !item.big;
		if (!this.x.ctx.handwritten || (plain && (isNumber(item.name) || item.name === 'String')))
			return atom(`Join(${items}, ${separator})`);
		return atom(`${this.support.call('JoinText')}(${items}, ${separator})`);
	}

	/** An array method as a value, or null when the name is not one. */
	call(e: B.CallExpression, name: string, subject: B.Expression): Out | null {
		const args = e.arguments;
		if (MUTATING.has(name)) {
			let out: Out = atom('Empty');
			this.x.before(() => {
				out = this.mutate(name, subject, args, true) ?? out;
			});
			return out;
		}
		const xs = this.x.text(subject);
		const list = (): string => this.x.calls.args(args);
		// An explicit undefined is not an omitted lastIndexOf position.
		const searchArgs = (): string => this.x.calls.args(args, undefined, true);
		switch (name) {
			case 'join':
				return this.join(subject, xs, args[0] ? this.x.text(args[0] as B.Expression) : '","');
			case 'indexOf':
				return atom(`${this.support.call('ArrayIndexOf')}(${xs}, ${searchArgs()})`);
			case 'lastIndexOf':
				return atom(`${this.support.call('ArrayLastIndexOf')}(${xs}, ${searchArgs()})`);
			case 'includes':
				return {
					text: `${this.support.call('ArrayIndexOf')}(${xs}, ${searchArgs()}) >= 0`,
					prec: PREC.compare,
				};
			case 'keys':
			case 'entries':
				return atom(`${this.support.call(name === 'keys' ? 'ArrayKeys' : 'ArrayEntries')}(${xs})`);
			case 'values':
				return atom(`${this.support.call('ArraySlice')}(${xs})`);
			case 'slice':
				return atom(
					`${this.support.call('ArraySlice')}(${[xs, list()].filter(Boolean).join(', ')})`,
				);
			case 'concat':
				return atom(
					`${this.support.call('ArrayConcat')}(${[xs, ...args.map((a) => this.part(a))].join(', ')})`,
				);
			case 'at': {
				const params = list();
				return atom(`${this.support.call('ArrayAt')}(${xs}${params ? `, ${params}` : ''})`);
			}
			case 'toString':
				return this.join(subject, xs, '","');
			default:
				return null;
		}
	}

	/** What `concat` takes: an array gives its items, and an object is one itself. */
	private part(a: B.Node): string {
		const e = a as B.Expression;
		if (a.type === 'SpreadElement' || !this.x.ctx.handwritten) return this.x.calls.args([e]);
		const t = this.x.kindOf(e);
		const text = this.x.text(e);
		if (t?.list || t?.array || isNumber(t?.name ?? '') || t?.name === 'String') return text;
		if (t?.dict) return `Array(${text})`;
		return `${this.support.call('ListPart')}(${text})`;
	}

	/** An array method as a statement, or null. */
	callStatement(e: B.CallExpression, name: string, subject: B.Expression): string[] | null {
		if (!MUTATING.has(name)) return null;
		this.x.before(() => this.mutate(name, subject, e.arguments, false));
		return [];
	}

	/** A method that changes the array; writes it (with a copy and store back for a field). */
	private mutate(
		name: string,
		subject: B.Expression,
		args: readonly B.Node[],
		value: boolean,
	): Out | null {
		const st = this.x.st;
		const { json } = this.x.sub.collections;
		// `(o[k] ??= []).push(x)`: the assignment, then the change to where it stored.
		const assigned = bare(subject);
		if (assigned.type === 'AssignmentExpression') {
			for (const l of this.x.sub.expressionStatement(assigned, assigned)) st.emit(l);
			return this.mutate(name, assigned.left as B.Expression, args, value);
		}
		subject = json.settled(subject) as B.Expression;
		const target = this.x.text(subject);
		// `o.list?.push(x)`: the array is in a temporary, and goes back where it came from.
		const origin = this.x.origin(subject);
		const plain = /^[A-Za-z_]\w*$/.test(target) && !origin;
		let xs = target;
		if (!plain && !origin) {
			xs = this.x.temp('items', listType());
			st.emit(`${xs} = ${target}`);
		}
		const spread = name === 'push' && args.some((a) => a.type === 'SpreadElement');
		const list = spread
			? ''
			: name === 'splice'
				? this.spliceArgs(args)
				: this.items(name, args, xs);
		const proc = PROCEDURE_OF[name];
		if (plain && value && !spread && proc) {
			// A variable: the support procedure changes it and gives the value, in place, so what
			// the expression reads before it sees the array as it was (as TypeScript does).
			return atom(`${this.support.call(proc)}(${[xs, list].filter(Boolean).join(', ')})`);
		}
		const result = value
			? this.x.temp('result', this.resultType(name, this.x.kindOf(subject)))
			: null;
		const call = (proc: string, extra = list): void => {
			const full = [xs, extra].filter(Boolean).join(', ');
			const callee = this.support.call(proc);
			if (result) st.emit(this.x.store(result, subject, `${callee}(${full})`, VARIANT));
			else st.emit(`${callee} ${full}`);
		};
		switch (name) {
			case 'push':
				if (args.some((a) => a.type === 'SpreadElement')) {
					const items = { type: 'ArrayExpression', elements: args } as B.ArrayExpression;
					st.emit(`${xs} = ${this.support.call('ArrayConcat')}(${xs}, ${this.x.text(items)})`);
					if (result) st.emit(`${result} = ${this.support.call('ArrayLength')}(${xs})`);
					break;
				}
				call('ArrayPush');
				break;
			case 'pop':
				call('ArrayPop');
				break;
			case 'shift':
				call('ArrayShift');
				break;
			case 'unshift':
				call('ArrayUnshift');
				break;
			case 'splice':
				call('ArraySplice');
				break;
			case 'fill':
				call('ArrayFill');
				break;
			case 'reverse':
				call('ArrayReverse');
				break;
		}
		if (origin) for (const l of json.returned(origin, xs)) st.emit(l);
		else if (!plain && isPlace(subject) && !this.isCopy(subject))
			st.emit(
				this.putInto(subject, xs) ??
					json.putBack(subject, this.x.alias(xs, listType()), xs) ??
					`${target} = ${xs}`,
			);
		return result ? atom(result) : null;
	}

	/** `m.get(k).push(x)` where nothing tells that `m` is a Map: `m.set(k, items)`. */
	private putInto(subject: B.Expression, items: string): string | null {
		const e = bare(subject);
		if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
		const map = e.callee.object as B.Expression;
		const [key] = e.arguments as B.Expression[];
		if (!key || e.callee.computed || !this.x.types.isUnknown(map)) return null;
		return `${this.support.call('CallMember')} ${this.x.text(map)}, "set", ${this.x.text(key)}, ${items}`;
	}

	/** `bank.log` of a getter that gives a new list each time: the change is seen nowhere. */
	private isCopy(e: B.Node): boolean {
		const at = bare(e);
		if (at.type !== 'MemberExpression' || at.computed || at.property.type !== 'Identifier')
			return false;
		const info = this.x.classOf(at.object);
		return !!info?.members.get(at.property.name.toLowerCase())?.givesCopy;
	}

	/**
	 * What is added to an array. An item of the same array goes in as its value, `(xs(0))`: a
	 * ParamArray takes the item itself, and VBA keeps an array as it is while an item of it is taken.
	 */
	private items(name: string, args: readonly B.Node[], xs: string): string {
		// `fill(undefined)`: the value is Empty, not an argument that is left out.
		if (name === 'fill' && args[0]?.type === 'Identifier' && args[0].name === 'undefined')
			return ['Empty', this.x.calls.args(args.slice(1))].filter(Boolean).join(', ');
		if (name !== 'push' && name !== 'unshift') return this.x.calls.args(args);
		if (args.some((a) => a.type === 'SpreadElement')) return this.x.calls.args(args);
		return args
			.map((a) => this.x.calls.args([a]))
			.map((text) => (text.startsWith(`${xs}(`) ? `(${text})` : text))
			.join(', ');
	}

	/** `splice(start, count, a, b)`: the items to insert are one array, as VBA has no ParamArray after an Optional. */
	private spliceArgs(args: readonly B.Node[]): string {
		const place = args.slice(0, 2);
		if (args.length < 3 || place.some((a) => a.type === 'SpreadElement'))
			return this.x.calls.args(args);
		const items = { type: 'ArrayExpression', elements: args.slice(2) } as B.ArrayExpression;
		return `${this.x.calls.args(place)}, ${this.x.sub.spread.array(items).text}`;
	}
}

/**
 * Whether an array came from a variable, a property or an item (`m.get(k)`), which gets the changed
 * one back. What a literal or another call gives is held nowhere.
 */
function isPlace(e: B.Node): boolean {
	const from = bare(e);
	if (from.type !== 'CallExpression') return !/^(?:Array|New)Expression$/.test(from.type);
	const { callee } = from;
	return (
		callee.type === 'MemberExpression' &&
		callee.property.type === 'Identifier' &&
		callee.property.name === 'get'
	);
}
