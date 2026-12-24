// ReDim and Erase, and the statements that rewrite a string in place (`Mid(s, i) = x`, `LSet`,
// `RSet`).
import type {
	EraseStatement,
	Expression,
	LSetStatement,
	MidAssignmentStatement,
	ReDimStatement,
} from 'vba-interpreter/lang';
import { assign, call, id, str, type Expr, type Stmt } from '../ts/ast';
import type { BodyTranslator } from './body';
import { spanned as stmt } from './context';
import { callsOut } from './lifetime';
import { recordArguments } from './records';
import { orderShows, storeLater, subscripts } from './value-first';

/** The bindings of a name that is a variable. */
const VARIABLES: ReadonlySet<string> = new Set(['variable', 'param']);

export class StorageStatements {
	constructor(private readonly body: BodyTranslator) {}

	private get x() {
		return this.body.x;
	}

	private get ctx() {
		return this.body.ctx;
	}

	private written(e: Expression): Expr {
		return this.x.calls.args.refs.target(e);
	}

	redim(s: ReDimStatement): Stmt[] {
		return s.clauses.flatMap((c) => this.body.unlocked(c.target, c.target, [this.resized(s, c)]));
	}

	private subscripts(e: Expression): Expression[] {
		return subscripts(e, (at) => this.ctx.bound.invocation(at)?.kind === 'index');
	}

	/** The bounds run before the subscripts of the array: `ReDim rows(F()).Items(G())`. */
	private resized(s: ReDimStatement, c: ReDimStatement['clauses'][number]): Stmt {
		const places = this.subscripts(c.target);
		const bounds = c.bounds.flatMap((b) => (b.lower ? [b.lower, b.upper] : [b.upper]));
		const dims = this.x.bounds(c.bounds);
		if (!bounds.some((b) => orderShows(this.body, b, places))) return this.resize(s, c, dims);
		const store = (next: Expr): Expr => {
			const out = this.resize(s, c, [{ kind: 'spread', operand: next }]);
			return out.kind === 'expr' ? out.expr : next;
		};
		return stmt(storeLater(this.body, { kind: 'array', items: dims }, store), c);
	}

	private resize(s: ReDimStatement, c: ReDimStatement['clauses'][number], dims: Expr[]): Stmt {
		const t = this.x.typeOf(c.target);
		const target = this.x.expr(c.target);
		if (s.preserve) {
			if (t.kind !== 'variant')
				return stmt(call(this.x.helper('ReDimPreserve'), [target, ...dims]), c);
			const type = c.asClause ? [this.elementOf(c)] : [];
			const args = [target, ...type, ...dims];
			const resized = call(this.x.helper('ReDimPreserveVariant'), args);
			return stmt(assign(this.written(c.target), resized), c);
		}
		if (t.kind === 'array') return stmt(call(this.x.helper('ReDim'), [target, ...dims]), c);
		if (!c.asClause && this.ctx.facts.usesTypedVariantArrays)
			return stmt(
				assign(this.written(c.target), call(this.x.helper('redimmedLike'), [target, ...dims])),
				c,
			);
		return stmt(
			assign(this.written(c.target), call(this.x.helper('redimmed'), [this.elementOf(c), ...dims])),
			c,
		);
	}

	/** The element type a ReDim gives an array in a Variant. */
	private elementOf({ asClause }: ReDimStatement['clauses'][number]): Expr {
		return str(
			asClause ? (asClause.type.builtin ?? this.projectType(asClause.type.name)) : 'Variant',
		);
	}

	/** A class of the project is held as any object. */
	private projectType(name: string): string {
		const isClass = this.ctx.bound.modules.some(
			(m) => m.kind !== 'standard' && m.name.toLowerCase() === name.toLowerCase(),
		);
		return isClass ? 'Object' : name;
	}

	erase(s: EraseStatement): Stmt[] {
		return s.targets.map((t) => stmt(call(this.x.helper('Erase'), [this.x.expr(t)]), t));
	}

	/** An index into what a Variant holds. */
	private isDynamic(e: Extract<Expression, { kind: 'CallOrIndex' }>): boolean {
		return (
			this.ctx.bound.invocation(e)?.kind === 'dynamic' && this.x.typeOf(e.target).kind === 'variant'
		);
	}

	/** A reference to an array element whose text a statement changes. */
	private element(e: Expression): Expr | undefined {
		if (e.kind !== 'CallOrIndex') return undefined;
		if (this.isDynamic(e)) {
			const indices = this.x.calls.args.written(e.args);
			return call(this.x.helper('refIndex'), [this.x.expr(e.target), ...indices]);
		}
		if (this.ctx.bound.invocation(e)?.kind !== 'index') return undefined;
		if (this.x.typeOf(e.target).kind !== 'array') return undefined;
		const indices = e.args.map((a) => (a.value ? this.x.long(a.value) : id('undefined')));
		return call(this.x.helper('refMidItem'), [this.x.expr(e.target), ...indices]);
	}

	/** Whether code of the program that `operands` run can store in the variable or field `e`. */
	private canChange(e: Expression, operands: readonly (Expression | null)[]): boolean {
		const { bound, facts } = this.ctx;
		if (!operands.some((o) => o !== null && callsOut(bound, o))) return false;
		if (e.kind !== 'Name') return true;
		const b = bound.binding(e);
		if (b?.kind === 'param') return facts.refParams.has(b.symbol);
		if (b?.kind !== 'variable') return false;
		return b.symbol.scope !== 'local' || facts.cells.has(b.symbol);
	}

	/**
	 * A reference to the place of `Mid`, `LSet` or `RSet`, where it has to be found once, before the
	 * operands run, and read after them: its index or an operand runs code of the program.
	 */
	private placeOnce(e: Expression, operands: readonly (Expression | null)[]): Expr | undefined {
		const { bound } = this.ctx;
		const element = e.kind === 'CallOrIndex';
		const indexed =
			element && (this.isDynamic(e) || e.args.some((a) => a.value && callsOut(bound, a.value)));
		if (element) return indexed || this.canChange(e, operands) ? this.element(e) : undefined;
		const kind = e.kind === 'Name' || e.kind === 'MemberAccess' ? bound.binding(e)?.kind : null;
		const field = kind === 'udtField' && e.kind === 'MemberAccess';
		if (!field && (kind === null || !VARIABLES.has(kind as string))) return undefined;
		const runs = field && e.object !== null && callsOut(bound, e.object);
		return runs || this.canChange(e, operands)
			? this.x.calls.args.refs.reference(e, false)
			: undefined;
	}

	/** `Mid(s, i, n) = x`, `LSet s = x`, `RSet s = x`: `s = MidSet(s, i, n, x)`. */
	stringStatement(s: MidAssignmentStatement | LSetStatement): Stmt[] {
		if (s.kind === 'MidAssignment') {
			const args = [
				this.x.expr(s.start),
				s.length ? this.x.expr(s.length) : id('undefined'),
				this.x.expr(s.value),
			];
			const place = s.target;
			const name = s.function === 'MidB' ? 'MidBSet' : 'MidSet';
			const element = this.element(place) ?? this.placeOnce(place, [s.start, s.length, s.value]);
			if (element) return [stmt(call(this.x.helper(`${name}Ref`), [element, ...args]), s)];
			const target = this.x.expr(place);
			return [stmt(assign(this.written(place), call(this.x.helper(name), [target, ...args])), s)];
		}
		const target = this.x.expr(s.target);
		const type = this.x.typeOf(s.target);
		if (type.kind === 'udt') {
			// Between records of one type it is an assignment.
			const source = this.x.typeOf(s.value);
			if (s.kind === 'LSet' && source.kind === 'udt' && source.udt === type.udt)
				return [
					stmt(
						assign(this.written(s.target), call(this.x.helper('copy'), [this.x.expr(s.value)])),
						s,
					),
				];
			const args = s.kind === 'LSet' && recordArguments(this.x, s.target, s.value);
			if (args) return [stmt(call(this.x.helper('LSetRecord'), args), s)];
			return this.body.untranslated(
				s,
				s.kind === 'LSet'
					? 'LSet between records that hold references (a String, a Variant, an object or a dynamic array) is not supported'
					: 'RSet between user-defined types is not supported',
			);
		}
		const element = this.placeOnce(s.target, [s.value]);
		if (element) {
			// The value runs before the subscripts of the place.
			const value = this.x.expr(s.value);
			const store = (v: Expr) => call(this.x.helper(`${s.kind}Ref`), [element, v]);
			const later = orderShows(this.body, s.value, this.subscripts(s.target));
			return [stmt(later ? storeLater(this.body, value, store) : store(value), s)];
		}
		const text = call(this.x.helper(s.kind), [target, this.x.expr(s.value)]);
		return [stmt(assign(this.written(s.target), text), s)];
	}
}
