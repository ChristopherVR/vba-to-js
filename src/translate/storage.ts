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

	private resized(s: ReDimStatement, c: ReDimStatement['clauses'][number]): Stmt {
		const t = this.x.typeOf(c.target);
		const target = this.x.expr(c.target);
		const dims = this.x.bounds(c.bounds);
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
			const element = this.element(place);
			if (element) return [stmt(call(this.x.helper(`${name}Ref`), [element, ...args]), s)];
			const target = this.x.expr(place);
			return this.rewrite(s, call(this.x.helper(name), [target, ...args]));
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
		// The place is found once: an index can run code.
		const { target: place } = s;
		const once =
			place.kind === 'CallOrIndex' &&
			(this.isDynamic(place) ||
				place.args.some((a) => a.value && callsOut(this.ctx.bound, a.value)));
		const element = once ? this.element(place) : undefined;
		if (element)
			return [stmt(call(this.x.helper(`${s.kind}Ref`), [element, this.x.expr(s.value)]), s)];
		const text = call(this.x.helper(s.kind), [target, this.x.expr(s.value)]);
		return this.rewrite(s, text);
	}

	/** Stores `text` into the target of `s`, when that is a place JavaScript can assign to. */
	private rewrite(s: MidAssignmentStatement | LSetStatement, text: Expr): Stmt[] {
		const place = this.written(s.target);
		if (['id', 'member', 'index'].includes(place.kind)) return [stmt(assign(place, text), s)];
		const name = s.kind === 'MidAssignment' ? s.function : s.kind;
		return this.body.untranslated(
			s,
			`${name} changes the text of a variable, an array element or a field: this target is a call`,
		);
	}
}
