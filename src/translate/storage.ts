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
		return s.clauses.map((c) => {
			const t = this.x.typeOf(c.target);
			const target = this.x.expr(c.target);
			const dims = this.x.bounds(c.bounds);
			if (s.preserve) {
				const helper = t.kind === 'variant' ? 'ReDimPreserveVariant' : 'ReDimPreserve';
				return stmt(call(this.x.helper(helper), [target, ...dims]), c);
			}
			if (t.kind === 'array') return stmt(call(this.x.helper('ReDim'), [target, ...dims]), c);
			if (!c.asClause && this.ctx.facts.usesTypedVariantArrays)
				return stmt(
					assign(this.written(c.target), call(this.x.helper('redimmedLike'), [target, ...dims])),
					c,
				);
			const element = c.asClause
				? str(c.asClause.type.builtin ?? this.projectType(c.asClause.type.name))
				: str('Variant');
			return stmt(
				assign(this.written(c.target), call(this.x.helper('redimmed'), [element, ...dims])),
				c,
			);
		});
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
			if (
				place.kind === 'CallOrIndex' &&
				this.ctx.bound.invocation(place)?.kind === 'index' &&
				this.x.typeOf(place.target).kind === 'array'
			) {
				const indices = place.args.map((a) => (a.value ? this.x.long(a.value) : id('undefined')));
				const target = call(this.x.helper('refMidItem'), [this.x.expr(place.target), ...indices]);
				return [stmt(call(this.x.helper(`${name}Ref`), [target, ...args]), s)];
			}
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
		const text = call(this.x.helper(s.kind), [target, this.x.expr(s.value)]);
		return [stmt(assign(this.written(s.target), text), s)];
	}
}
