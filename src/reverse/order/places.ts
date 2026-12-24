// What is known of the places an expression uses where it stands: its variables, the kinds of its
// values, and what it reads and changes.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { bare } from '../substitutes/bare';
import { overlap, type Effects, type Surroundings } from './effects';
import type { Role } from './slots';

/** An operand, and what writing it the first time showed. */
export interface Slot {
	readonly node: B.Expression;
	readonly role: Role;
	readonly effects: Effects;
	/** Its text, once written. */
	text: string | null;
	/** When it was written, among the operands of its expression. */
	at: number;
	/** Whether it wrote lines before the statement. */
	lines: boolean;
}

/** Array methods that change the array they are called on, which has to be the array itself. */
export const CHANGES_ARRAY = /^(?:push|pop|shift|unshift|reverse|splice|fill|sort)$/;

export const isValue = (s: Slot): boolean => s.role === 'value' || s.role === 'spread';

export class Places {
	constructor(private readonly x: ExpressionWriter) {}

	/** Whether the order is looked at: in code written by hand, when it is written for good. */
	get active(): boolean {
		return this.x.ctx.handwritten && !this.x.probing;
	}

	isOwnMethod(name: string): boolean {
		return this.x.functions.method(name).length > 0;
	}

	isVariable(e: B.Identifier): boolean {
		const { proc, sub, ctx } = this.x;
		return (
			!!proc.lookup(e.name) ||
			!!sub.lambdas.env.analysis?.references.get(e) ||
			(ctx.imported.has(e.name) && !sub.lambdas.isFunctionName(e.name) && !!this.x.kindOf(e))
		);
	}

	/** Whether a value is an object, which a temporary can hold and still be the same. */
	isObject(e: B.Node): boolean {
		if (e.type === 'ThisExpression') return true;
		const t = this.x.kindOf(e);
		return !!t && !t.array && !t.list && t.object;
	}

	/** Whether a value has no parts: a number, a text or a Boolean. */
	private isPrimitive(e: B.Node): boolean {
		const t = this.x.kindOf(e);
		return !!t && !t.array && !t.list && !t.object && !t.json && (t.name !== 'Variant' || !!t.big);
	}

	readonly surroundings: Surroundings = {
		variable: (name) => {
			const { proc, ctx } = this.x;
			const from = ctx.imported.get(name);
			const isOutside = !proc.locals.has(name.toLowerCase()) && (from || this.isGlobal(name));
			return isOutside ? `m:${from?.name ?? name}` : `v:${name}`;
		},
		ofModule: (name, member) =>
			this.x.ctx.namespaces.has(name) && !this.x.proc.locals.has(name.toLowerCase())
				? `m:${member}`
				: null,
		isPrimitive: (e) => this.isPrimitive(e),
		isArray: (e) => this.x.isArray(e),
		isOwn: (e) => {
			const t = this.x.kindOf(e);
			return !!this.x.classOf(e) || (t?.dict === 'record' && !t.json);
		},
		isFresh: () => false,
	};

	private isGlobal(name: string): boolean {
		const { ctx } = this.x;
		return ctx.globals.has(name.toLowerCase()) || ctx.info.functions.has(name.toLowerCase());
	}

	effects(e: B.Node): Effects {
		return this.x.functions.effects(e, this.surroundings);
	}

	/** An operand, not written yet. */
	slot(node: B.Expression, role: Role): Slot {
		let effects = this.effects(node);
		// `...xs` reads the items as well.
		if (role === 'spread') effects = { ...effects, reads: new Set([...effects.reads, 'e', 'p:*']) };
		return { node, role, effects, text: null, at: 0, lines: false };
	}

	/** The operands that may change what a place holds. */
	changesPlace(place: B.Expression, slots: readonly Slot[]): number[] {
		const at = bare(place);
		const own = new Set(
			at.type === 'MemberExpression' ? this.x.functions.placesOf(at, this.surroundings) : [],
		);
		const found = slots.flatMap((s, i) =>
			isValue(s) && overlap(s.effects.writes, new Set([...own, 'e'])) ? [i] : [],
		);
		own.delete('e');
		if (at.type === 'MemberExpression' && !at.computed)
			if (found.some((i) => overlap((slots[i] as Slot).effects.writes, own)))
				this.x.ctx.semantics(
					place,
					'What is stored here may replace the array that it is stored in: TypeScript changes the array of before, VBA the one of after',
				);
		return found;
	}
}
