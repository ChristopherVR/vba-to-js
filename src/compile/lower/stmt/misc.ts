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
	ReDimStatement,
} from 'vba-interpreter/lang';
import { scalarType, type ScalarTypeName } from 'vba-interpreter/semantic';
import { storageVtOf } from '../repr';
import { array, exprStmt, lit, method, prop, rtCall } from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { ME } from '../context';
import { LowerError } from '../errors';
import type { StatementScope } from './context';
import { outputParts } from './output';

const VARIANT_VT = 12;

/** The type `As` gives the elements of an array in a Variant (a record type is not supported). */
function elementType(clause: ReDimStatement['clauses'][number]): { readonly vt: number } | null {
	const as = clause.asClause;
	const name = as?.type.builtin;
	if (!as || !name || as.fixedLength || name === 'Any') return null;
	if (name === 'Variant') return { vt: VARIANT_VT };
	return name === 'Object' ? OBJECT_ELEMENT : { vt: scalarType(name as ScalarTypeName).vt };
}

const OBJECT_ELEMENT = { vt: 9 };

export class MiscLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	print(s: PrintStatement): JsStmt[] {
		return [exprStmt(rtCall('print', array(outputParts(this.L, s.items))))];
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
			const named = declared.kind === 'array' ? null : elementType(c);
			const elemVt =
				declared.kind === 'array' ? storageVtOf(declared.element) : (named?.vt ?? VARIANT_VT);
			const v = this.L.coerce.toValue({ expr: place.read(), repr: place.repr, type: place.type });
			const typed = named ? [lit(true)] : [];
			const resized = rtCall('redimV', v, lit(elemVt), bounds, lit(s.preserve), ...typed);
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
		const target = this.L.expr(s.target);
		const updated = rtCall(
			s.function === 'MidB' ? 'midBSet' : 'midSet',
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
		return this.storeString(s.target, rtCall(fn, target, this.L.simpleValue(s.value)));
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
