// The remaining executable statements: Debug.Print, RaiseEvent, Error, ReDim, Erase, Mid/LSet/RSet,
// Stop and End. File I/O and Name have no file system here, so they raise error 445 when reached.
import type {
	EraseStatement,
	ErrorStatement,
	Expression,
	LSetStatement,
	MidAssignmentStatement,
	PrintStatement,
	RaiseEventStatement,
	ReDimStatement,
} from 'vba-interpreter/lang';
import { storageVtOf } from '../repr';
import { array, exprStmt, lit, method, prop, rtCall } from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { ME } from '../context';
import { LowerError } from '../errors';
import type { StatementScope } from './context';

export class MiscLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	print(s: PrintStatement): JsStmt[] {
		if (s.channel === 'file') return [exprStmt(rtCall('raise', lit(445)))];
		const parts: JsExpr[] = [];
		for (const item of s.items) {
			if (item.form === 'spc')
				parts.push(rtCall('pspc', item.value ? this.L.raw(item.value, 3) : lit(0)));
			else if (item.form === 'tab') {
				parts.push(rtCall('ptab', item.value ? this.L.raw(item.value, 3) : lit(undefined)));
			} else if (item.value) parts.push(rtCall('pv', this.L.simpleValue(item.value)));
			if (item.separator) parts.push(rtCall('psep', lit(item.separator === ';')));
		}
		return [exprStmt(rtCall('print', array(parts)))];
	}

	raiseEvent(s: RaiseEventStatement): JsStmt[] {
		const refs = s.args.map((a) =>
			a.value ? this.L.calls.args.reference(a.value) : rtCall('tmp', lit(null)),
		);
		return [exprStmt(this.L.settle(rtCall('raiseEvent', ME, lit(s.name.name), array(refs))))];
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
			const bounds = array(
				c.bounds.flatMap((d) => [
					d.lower ? this.L.raw(d.lower, 3) : lit(base),
					this.L.raw(d.upper, 3),
				]),
			);
			if (!place) {
				if (b?.kind !== 'udtField' || c.target.kind !== 'MemberAccess') {
					throw new LowerError('ReDim needs an array variable', c.span);
				}
				// `ReDim u.items(n)`: resize the field's array and store it back.
				const holder = prop(this.L.exprs.names.object(c.target), 'v');
				const t = b.field.type;
				const elemVt = storageVtOf(t.kind === 'array' ? t.element : t);
				const current = method(holder, 'get', lit(b.field.name));
				const resized = rtCall('redimV', current, lit(elemVt), bounds, lit(s.preserve));
				out.push(exprStmt(method(holder, 'set', lit(b.field.name), resized)));
				continue;
			}
			if (place.repr.kind === 'array') {
				out.push(exprStmt(rtCall('redim', place.read(), bounds, lit(s.preserve))));
				continue;
			}
			const declared = this.L.typeOf(c.target);
			const elemVt = declared.kind === 'array' ? storageVtOf(declared.element) : 12;
			const v = this.L.coerce.toValue({ expr: place.read(), repr: place.repr, type: place.type });
			const resized = rtCall('redimV', v, lit(elemVt), bounds, lit(s.preserve));
			out.push(
				place.write(
					this.L.coerce.toRepr(
						{ expr: resized, repr: { kind: 'value', vt: 8192 }, type: declared },
						place.repr,
					),
				),
			);
		}
		return out;
	}

	erase(s: EraseStatement): JsStmt[] {
		return s.targets.map((t) => exprStmt(method(this.L.calls.arrayOf(t), 'erase')));
	}

	midAssignment(s: MidAssignmentStatement): JsStmt[] {
		if (s.function === 'MidB') return [exprStmt(rtCall('raise', lit(445)))];
		const target = this.L.expr(s.target);
		const updated = rtCall(
			'midSet',
			this.L.coerce.toValue(target),
			this.L.simpleValue(s.start),
			s.length ? this.L.simpleValue(s.length) : lit(undefined),
			this.L.simpleValue(s.value),
		);
		return this.storeString(s.target, updated);
	}

	lset(s: LSetStatement): JsStmt[] {
		if (this.L.typeOf(s.target).kind === 'udt') {
			// Between records: the runtime copies the source's image into the target in place.
			return [exprStmt(rtCall('lsetRec', this.L.value(s.target), this.L.value(s.value)))];
		}
		const target = this.L.coerce.toValue(this.L.expr(s.target));
		const fn = s.kind === 'LSet' ? 'lset' : 'rset';
		return this.storeString(s.target, rtCall(fn, target, this.L.value(s.value)));
	}

	private storeString(target: Expression, value: JsExpr): JsStmt[] {
		const rhs = {
			expr: value,
			repr: { kind: 'value', vt: 8 } as const,
			type: this.L.typeOf(target),
		};
		return this.scope.assignments.store(target, rhs, null, false);
	}
}
