// An array in a field of another object (`box.items[0]`), in an environment a closure shares, or
// behind an accessor. VBA gives a copy of such an array: a store into one of its items would change
// the copy alone, so the array is taken into a variable, changed there and stored back. An item is
// read with an empty pair of parentheses first (`box.items()(0)`): when `box` is an Object or a
// Variant, `box.items(0)` passes the index to the member, which is error 451.
import type * as B from '@babel/types';
import { find } from '../desugar/rewrite';
import type { ExpressionWriter } from '../expressions';
import { listType, VARIANT } from '../types';

const lower = (s: string): string => s.toLowerCase();

const bare = (e: B.Node): B.Node =>
	e.type === 'TSNonNullExpression' ||
	e.type === 'ParenthesizedExpression' ||
	e.type === 'TSAsExpression'
		? bare(e.expression)
		: e;

const acts = (e: B.Node): boolean =>
	find(e, (n): n is B.Node =>
		/^(?:Call|New|Await|Assignment|Update|Optional\w*Call)Expression$/.test(n.type),
	).length > 0;

export class HeldArrays {
	constructor(private readonly x: ExpressionWriter) {}

	/** Whether a class of the program has the member, as a field or behind an accessor. */
	private isMember(name: string): boolean {
		for (const { members } of this.x.ctx.program.classes.values()) {
			const kind = members.get(lower(name))?.kind;
			if (kind === 'field' || kind === 'property') return true;
		}
		return false;
	}

	/** `()` before the index of an item that is read through a late-bound member. */
	gap(base: B.Node, text: string): string {
		if (!this.x.ctx.handwritten || text.endsWith(')')) return '';
		// `Object.keys(o)[0]`: the index would go to the method of the Dictionary.
		if (/\.(?:Keys|Items)$/.test(text)) return '()';
		const e = bare(base);
		if (this.x.isBareCall(e, text)) return '()';
		if (e.type === 'Identifier') return /\.Parent\.\w+$/.test(text) ? '()' : '';
		if (e.type !== 'MemberExpression' && e.type !== 'OptionalMemberExpression') return '';
		if (e.computed || e.property.type !== 'Identifier' || !this.isMember(e.property.name))
			return '';
		// `rows()(0)` reads a property of the class itself before the index.
		if (bare(e.object).type === 'ThisExpression')
			return this.x.ctx.info.cls?.members.get(lower(e.property.name))?.kind === 'property'
				? '()'
				: '';
		if (!text.includes('.')) return '';
		return '()';
	}

	/** The array an item is in, when a store into it would change a copy. */
	private holder(target: B.Node): B.Expression | null {
		let e = bare(target);
		if (e.type !== 'MemberExpression' || !e.computed) return null;
		while (e.type === 'MemberExpression' && e.computed) e = bare(e.object);
		const kind = this.x.kindOf(e);
		if (kind && (kind.dict || kind.json || (kind.object && !kind.array && !kind.list))) return null;
		if (e.type === 'Identifier')
			return /^\w+(?:\.Parent)*\.\w+$/.test(this.x.probe(e)) && !this.x.ctx.imported.has(e.name)
				? e
				: null;
		if (e.type !== 'MemberExpression' || e.property.type !== 'Identifier') return null;
		if (bare(e.object).type === 'ThisExpression')
			return this.x.ctx.info.cls?.members.get(lower(e.property.name))?.kind === 'property'
				? e
				: null;
		// What a Dictionary or an untyped value holds is stored by `JsonPlaces`.
		if (this.x.kindOf(e.object)?.dict) return null;
		return kind?.list || kind?.array || this.isMember(e.property.name) ? e : null;
	}

	/** A store into an item of such an array: the copy, the store and the store back. */
	assignment(e: B.AssignmentExpression): string | null {
		if (!this.x.ctx.handwritten) return null;
		const held = this.holder(e.left);
		if (!held) return null;
		const { x } = this;
		const { support } = x.ctx.generated;
		let { right } = e;
		if (acts(right)) {
			const type = x.kindOf(right);
			const value = x.temp('value', type);
			const text = x.text(right);
			x.before(() => x.st.emit(x.store(value, right, text, type)));
			right = x.alias(value, type);
		}
		const known = x.kindOf(held);
		const isArray = !!known && (!!known.list || known.array);
		const from = x.text(held);
		const items = x.temp('items', listType());
		x.before(() =>
			x.st.emit(isArray ? `${items} = ${from}` : `${support.call('LetAny')} ${items}, ${from}`),
		);
		const alias = x.alias(items, known ?? VARIANT);
		const swap = (n: B.Node): B.Node =>
			n === held
				? alias
				: n.type === 'MemberExpression'
					? { ...n, object: swap(n.object) as B.Expression }
					: 'expression' in n
						? swap(n.expression as B.Node)
						: n;
		const stored = x.st.simple.assignment({
			...e,
			left: swap(e.left) as B.MemberExpression,
			right,
		});
		const { unknown } = x.sub;
		const back = unknown.takes(held) ? unknown.store(held, items) : `${from} = ${items}`;
		return `${stored}\n${isArray ? back : `If Not IsObject(${items}) Then ${back}`}`;
	}

	/** `box.items[0]++` as the store it is, when the item is in such an array. */
	update(e: B.UpdateExpression): B.AssignmentExpression | null {
		if (!this.x.ctx.handwritten) return null;
		const { argument } = e;
		const byName =
			argument.type === 'MemberExpression' &&
			argument.computed &&
			!!this.x.classOf(argument.object);
		if (!byName && !this.holder(argument)) return null;
		return {
			type: 'AssignmentExpression',
			operator: e.operator === '++' ? '+=' : '-=',
			left: e.argument,
			right: { type: 'NumericLiteral', value: 1 },
			loc: e.loc,
		} as B.AssignmentExpression;
	}
}
