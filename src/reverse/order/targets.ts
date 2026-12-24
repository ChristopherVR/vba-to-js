// The order of an assignment: the parts of its target, then its value, then the store.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { bare } from '../substitutes/bare';
import { conflict, type Effects } from './effects';
import { CHANGES_ARRAY, type Places, type Slot } from './places';
import { placeParts } from './slots';

export class TargetOrder {
	/** Assignments whose parts are in order as they are. */
	private readonly settled = new WeakSet<B.Node>();

	constructor(
		private readonly x: ExpressionWriter,
		private readonly places: Places,
		/** Evaluates an operand now, into a temporary. */
		private readonly hold: (e: B.Expression) => B.Expression,
	) {}

	/**
	 * An assignment (or `x++`) whose target and value are in order: the parts of the target before the
	 * value, the target of `x += f()` read before `f` runs, and nothing evaluated twice. `again` says
	 * that the target is read once more, for the value of the assignment.
	 */
	store<T extends B.AssignmentExpression | B.UpdateExpression>(e: T, again = false): T {
		if (!this.places.active || this.settled.has(e)) return e;
		const n = e as B.AssignmentExpression | B.UpdateExpression;
		const isUpdate = n.type === 'UpdateExpression';
		const target = bare(isUpdate ? n.argument : n.left) as B.Expression;
		if (target.type !== 'Identifier' && target.type !== 'MemberExpression') return e;
		const right = isUpdate ? null : n.right;
		const compound = isUpdate || n.operator !== '=';
		const isObject = (o: B.Expression): boolean => this.places.isObject(o);
		const parts: Slot[] = [];
		if (target.type === 'MemberExpression')
			placeParts(
				target,
				(node, role) => {
					if (node.type !== 'Identifier' || this.places.isVariable(node) || role !== 'object')
						parts.push(this.places.slot(node, role));
					return node;
				},
				isObject,
			);
		const value = right && this.places.slot(right, 'value');
		const keep = new Set<number>();
		for (let i = parts.length - 1; i >= 0; i--) {
			const a = parts[i] as Slot;
			const later = [...parts.slice(i + 1), ...(value ? [value] : [])];
			if (
				((compound || again) && a.effects.writes.size > 0) ||
				later.some((b) => conflict(a.effects, b.effects))
			)
				keep.add(i);
		}
		const arithmetic = !isUpdate && compound && !/^(?:\?\?|\|\||&&)=$/.test(n.operator);
		const self = arithmetic && value ? conflict(this.selfRead(target), value.effects) : false;
		const copied =
			!!value &&
			target.type === 'MemberExpression' &&
			this.isCopied(target) &&
			this.places.changesPlace(target.object as B.Expression, [value]).length > 0;
		// `x = (o.level = 4)` is 4, whatever the setter keeps.
		const set = again && !isUpdate && (arithmetic || !compound) && this.hasSetter(target);
		if (!keep.size && !self && !copied && !set) return e;
		let i = 0;
		const place = !keep.size
			? target
			: placeParts(
					target,
					(node, role) => {
						if (node.type === 'Identifier' && !this.places.isVariable(node) && role === 'object')
							return node;
						return keep.has(i++) ? this.hold(node) : node;
					},
					isObject,
				);
		if (isUpdate) return this.done({ ...n, argument: place } as T);
		let { operator } = n;
		let given = n.right;
		if (self || (set && compound)) {
			given = {
				type: 'BinaryExpression',
				operator: operator.slice(0, -1),
				left: self ? this.hold(place) : place,
				right: given,
				loc: n.loc,
			} as B.BinaryExpression;
			operator = '=';
		}
		if (copied || set) given = this.hold(given);
		return this.done({ ...n, operator, left: place as B.LVal, right: given } as T);
	}

	private done<T extends B.Node>(e: T): T {
		this.settled.add(e);
		return e;
	}

	/** What reading a target alone reads. */
	private selfRead(target: B.Expression): Effects {
		const { reads } = this.places.effects(target);
		return { reads, writes: new Set() };
	}

	/** Whether a place is stored to by code of the program, which can store something else. */
	hasSetter(place: B.Node): boolean {
		const at = bare(place);
		if (!this.places.active || at.type !== 'MemberExpression' || at.computed) return false;
		const { property } = at;
		return property.type === 'Identifier' && this.x.functions.setter(property.name).length > 0;
	}

	/** Whether a store goes through a copy that is taken before the value is worked out. */
	private isCopied(target: B.MemberExpression): boolean {
		const { json } = this.x.sub.collections;
		return target.computed && (json.isPart(target) || json.isCopied(target));
	}

	/** Whether `box.items?.push(x)` changes an array where it is, a place that can be named twice. */
	changesInPlace(method: B.Node, place: B.Expression): boolean {
		if (!this.places.active || method.type !== 'OptionalMemberExpression') return false;
		const { property } = method;
		if (property.type !== 'Identifier' || !CHANGES_ARRAY.test(property.name)) return false;
		if (this.places.isObject(place) || this.places.isOwnMethod(property.name)) return false;
		return this.places.effects(place).writes.size === 0;
	}
}
