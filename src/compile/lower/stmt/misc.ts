// The remaining executable statements: Debug.Print, RaiseEvent, Error, ReDim, Erase, Mid/LSet/RSet,
// Stop and End. The file statements (Print # among them) are in files.ts.
import type {
	EraseStatement,
	ErrorStatement,
	Expression,
	LSetStatement,
	MidAssignmentStatement,
	PrintStatement,
	RaiseEventStatement,
	ReDimClause,
	ReDimStatement,
} from 'vba-interpreter/lang';
import { vtOfScalar, type StaticType } from 'vba-interpreter/semantic';
import { storageVtOf } from '../repr';
import { array, assign, exprStmt, lit, method, prop, rtCall } from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { ME } from '../context';
import { LowerError } from '../errors';
import { InitialValues } from '../init';
import { eventParamType } from '../../../order/event-params';
import { isInert } from '../../../order/runs-code';
import type { StatementScope } from './context';
import { outputParts } from './output';

const VARIANT_VT = 12;

export class MiscLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	print(s: PrintStatement): JsStmt[] {
		return [exprStmt(rtCall('print', array(outputParts(this.L, s.items))))];
	}

	raiseEvent(s: RaiseEventStatement): JsStmt[] {
		const sources = s.args.map((a) => a.value);
		const { bound, module } = this.L.ctx;
		const name = s.name.name.toLowerCase();
		const event = module.events.find((e) => e.name.toLowerCase() === name);
		const refs = s.args.map((a, i) => {
			if (!a.value) return rtCall('tmp', lit(null));
			const p = event?.parameters[i];
			const type = p ? eventParamType(bound, module, p) : null;
			return this.raised(a.value, type, p?.passing === 'ByVal');
		});
		return [
			exprStmt(
				this.L.settle(
					rtCall('raiseEvent', ME, lit(s.name.name), array(this.L.held.list(sources, refs))),
				),
			),
		];
	}

	/** An argument of RaiseEvent: a variable, or a value converted to the parameter's type. */
	private raised(e: Expression, type: StaticType | null, byVal: boolean): JsExpr {
		const { args } = this.L.calls;
		if (type?.kind !== 'scalar' || (!byVal && args.isReference(e))) return args.reference(e);
		const value = this.L.scalar(this.L.expr(e));
		return args.cell(this.L.coerce.toStoredValue(value, vtOfScalar(type.name)), false);
	}

	error(s: ErrorStatement): JsStmt[] {
		return [exprStmt(rtCall('raise', this.L.raw(s.number, 3)))];
	}

	reDim(s: ReDimStatement): JsStmt[] {
		const out: JsStmt[] = [];
		const base = this.L.ctx.module.options.base;
		for (const c of s.clauses) {
			const b = this.L.ctx.bound.binding(c.target);
			const place = b ? this.L.exprs.names.place(b) : null;
			const bounds = this.bounds(c, base, place !== null, out);
			if (!place) {
				if (b?.kind !== 'udtField' || c.target.kind !== 'MemberAccess') {
					throw new LowerError('ReDim needs an array variable', c.span);
				}
				// `ReDim u.items(n)` resizes the field's array where it is.
				const holder = prop(this.L.exprs.names.object(c.target), 'v');
				const current = method(holder, 'get', lit(b.field.name));
				if (b.field.type.kind === 'array') {
					out.push(exprStmt(rtCall('redim', rtCall('arrayOf', current), bounds, lit(s.preserve))));
					continue;
				}
				const resized = this.resized(c, current, bounds, s.preserve);
				out.push(exprStmt(method(holder, 'set', lit(b.field.name), resized)));
				continue;
			}
			if (place.repr.kind === 'array') {
				out.push(exprStmt(rtCall('redim', place.read(), bounds, lit(s.preserve))));
				continue;
			}
			const declared = this.L.typeOf(c.target);
			const v = this.L.coerce.toValue({ expr: place.read(), repr: place.repr, type: place.type });
			if (declared.kind === 'array') {
				// An array parameter is the caller's array, resized where it is.
				out.push(exprStmt(rtCall('redim', rtCall('arrayOf', v), bounds, lit(s.preserve))));
				continue;
			}
			// The array is a new one or, with Preserve, the variable's own: neither is copied.
			const resized = this.resized(c, v, bounds, s.preserve);
			out.push(
				place.write(
					this.L.coerce.toRepr(
						{ expr: resized, repr: { kind: 'value', vt: 8192 }, type: declared },
						place.repr,
						false,
					),
				),
			);
		}
		return out;
	}

	/** The bounds of a ReDim, evaluated before its array is looked up when that can show. */
	private bounds(c: ReDimClause, base: number, variable: boolean, before: JsStmt[]): JsExpr {
		const bounds = array(
			c.bounds.flatMap((d) => [d.lower ? this.bound(d.lower) : lit(base), this.bound(d.upper)]),
		);
		const given = c.bounds.flatMap((d) => (d.lower ? [d.lower, d.upper] : [d.upper]));
		const early = (e: Expression) =>
			// A bound may also fail to convert, before an index of the array's element runs code.
			variable ? this.L.held.runs(e) : e.kind !== 'NumberLiteral';
		if (!given.some(early)) return bounds;
		const t = this.L.ctx.declare(this.L.ctx.temp('bounds'));
		before.push(exprStmt(assign(t, bounds)));
		return t;
	}

	private bound(e: Expression): JsExpr {
		return this.L.order.alone(e, () => this.L.raw(e, 3));
	}

	/** What a Variant holds after ReDim, whose `As` clause gives a new array its element type. */
	private resized(c: ReDimClause, held: JsExpr, bounds: JsExpr, preserve: boolean): JsExpr {
		const { bound, module } = this.L.ctx;
		const named = bound.redimType(c);
		const elemVt = named ? storageVtOf(named) : VARIANT_VT;
		const typed = named
			? [lit(module.basic ? 'basic' : true), ...new InitialValues(this.L).element(named)]
			: [];
		return rtCall('redimV', held, lit(elemVt), bounds, lit(preserve), ...typed);
	}

	erase(s: EraseStatement): JsStmt[] {
		return s.targets.map((t) => exprStmt(method(this.L.calls.arrayOf(t), 'erase')));
	}

	midAssignment(s: MidAssignmentStatement): JsStmt[] {
		const fn = s.function === 'MidB' ? 'midBSet' : 'midSet';
		const operands = [s.start, s.length, s.value];
		return this.inPlace(
			s.target,
			operands,
			(target, values) => rtCall(fn, target, ...values),
			this.slotFirst(s.target, operands),
		);
	}

	lset(s: LSetStatement): JsStmt[] {
		if (this.L.typeOf(s.target).kind === 'udt') {
			// Between records: the runtime copies the source's image into the target in place.
			return [exprStmt(rtCall('lsetRec', this.L.value(s.target), this.L.value(s.value)))];
		}
		const fn = s.kind === 'LSet' ? 'lset' : 'rset';
		return this.inPlace(s.target, [s.value], (target, values) => rtCall(fn, target, ...values));
	}

	/**
	 * Whether `Mid` has to find the array element it changes before its operands are evaluated, as
	 * Excel does: the subscripts run first, and one out of bounds raises error 9 before the rest.
	 * A record's field in an element follows the same rule, which was not compared with Excel.
	 */
	private slotFirst(target: Expression, operands: readonly (Expression | null)[]): boolean {
		const { ctx, held, calls } = this.L;
		if (!calls.args.isReference(target) || !this.inElement(target)) return false;
		return held.runs(target) || operands.some((e) => e !== null && !isInert(ctx.bound, e));
	}

	/** Whether a variable, given as such, is an array element or in the record of one. */
	private inElement(e: Expression | null): boolean {
		if (e?.kind === 'CallOrIndex') return true;
		if (e?.kind !== 'MemberAccess') return false;
		return this.inElement(e.object ?? this.L.ctx.bound.withBlock(e)?.statement.object ?? null);
	}

	/**
	 * Replaces part of the string in `target`, looked up once: an operand may change it, and its index
	 * may run code. The operands are evaluated first, or with `slotFirst` between finding the element
	 * and reading it, its array free for them to resize.
	 */
	private inPlace(
		target: Expression,
		operands: readonly (Expression | null)[],
		replaced: (target: JsExpr, values: readonly JsExpr[]) => JsExpr,
		slotFirst = false,
	): JsStmt[] {
		const { ctx, held, calls } = this.L;
		const once = slotFirst || (held.runs(target) && calls.args.isReference(target));
		const out: JsStmt[] = [];
		const first = (value: JsExpr, name: string): JsExpr => {
			const t = ctx.declare(ctx.temp(name));
			out.push(exprStmt(assign(t, value)));
			return t;
		};
		const slot = slotFirst ? first(calls.args.reference(target), 'target') : null;
		const early = once || operands.some((e) => held.runs(e));
		const values = operands.map((e) => {
			if (!e) return lit(undefined);
			const plain = this.L.simpleValue(e);
			const value = slot && held.runs(e) ? held.withoutLocks(plain) : plain;
			return early && e.kind !== 'NumberLiteral' && e.kind !== 'StringLiteral'
				? first(value, 'part')
				: value;
		});
		if (once) {
			const ref = slot ?? first(calls.args.reference(target), 'target');
			out.push(exprStmt(method(ref, 'set', replaced(method(ref, 'get'), values))));
			return out;
		}
		const rhs = {
			expr: replaced(this.L.coerce.toValue(this.L.expr(target)), values),
			repr: { kind: 'value', vt: 8 } as const,
			type: this.L.typeOf(target),
		};
		return [...out, ...this.scope.assignments.store(target, rhs, null, false)];
	}
}
