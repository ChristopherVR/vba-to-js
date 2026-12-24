// Control flow: If, Select Case, With and Exit, as the natural TypeScript statement for each.
// Loops are in `loops.ts`.
import type {
	ExitStatement,
	Expression,
	IfStatement,
	SelectCaseStatement,
	WithStatement,
} from 'vba-interpreter/lang';
import { call, exprStmt, id, type Expr, type IfStmt, type Stmt } from '../ts/ast';
import type { BodyTranslator } from './body';
import { at } from './context';
import { dropsObjects, endTest, holdsObject, subjectSlot } from './lifetime';
import { Selection } from './select';
import { isStable, withName } from './stable';

export class ControlTranslator {
	readonly select: Selection;

	constructor(private readonly body: BodyTranslator) {
		this.select = new Selection(body);
	}

	private get x() {
		return this.body.x;
	}

	ifStatement(s: IfStatement): Stmt[] {
		const header = this.body.ctx.comments.trailingOn(s.span.start.line);
		const build = (i: number): IfStmt => {
			const branch = s.branches[i];
			if (!branch) throw new Error('if without branches');
			const nextStart =
				s.branches[i + 1]?.span.start.offset ??
				s.elseBody?.[0]?.span.start.offset ??
				s.span.end.offset;
			const then = this.body.list(branch.body, nextStart, branch.span.start.line);
			const rest =
				i + 1 < s.branches.length
					? build(i + 1)
					: s.elseBody
						? this.body.list(s.elseBody, s.span.end.offset, s.elseBody[0]?.span.start.line ?? 0)
						: undefined;
			return {
				kind: 'if',
				test: this.body.proc.jumps.condition(this.test(branch.condition)),
				then,
				else: rest,
				at: at(branch.span),
				trailing: i === 0 && header ? header.text : undefined,
			};
		};
		return [build(0)];
	}

	/** A condition, after which what it dropped terminates. */
	test(e: Expression, ahead = true): Expr {
		return endTest(this.x, this.x.cond(e, ahead), e);
	}

	selectCase(s: SelectCaseStatement): Stmt[] {
		return this.select.translate(s);
	}

	/** `With subject`: a const in a block (or the variable itself when the subject is one). */
	withBlock(s: WithStatement): Stmt[] {
		const subject = this.x.expr(s.object);
		// A variable the block does not assign is its own alias; anything else is evaluated once.
		const simple =
			s.object.kind === 'Name' &&
			// A record is reached through its variable in VBA, so the alias follows reassignment.
			(this.x.typeOf(s.object).kind === 'udt' ||
				(subject.kind === 'id' &&
					// Counting objects, the block keeps the object its variable had.
					!(this.body.proc.objectSlots && holdsObject(this.x.typeOf(s.object))) &&
					isStable(s.object, s.body, this.body)));
		if (simple) {
			this.body.proc.withs.set(s, subject);
			return this.body.list(s.body, s.span.end.offset, s.span.start.line);
		}
		const init = this.body.proc.jumps.subject(s.object, subject);
		const name = this.body.proc.fresh(withName(s.object));
		const alias = id(name);
		this.body.ctx.waits?.like(alias, subject);
		this.body.proc.withs.set(s, alias);
		const inner = this.holdSubject(
			s,
			id(name),
			this.body.list(s.body, s.span.end.offset, s.span.start.line),
		);
		return [
			{
				kind: 'block',
				body: [{ kind: 'var', keyword: 'const', name, init, at: at(s.span) }, ...inner],
				at: at(s.span),
			},
		];
	}

	/** The block holds its subject until End With; Exit keeps it until the procedure leaves. */
	private holdSubject(s: WithStatement, subject: Expr, body: Stmt[]): Stmt[] {
		if (!this.body.proc.objectSlots || !holdsObject(this.x.typeOf(s.object))) return body;
		const slot = subjectSlot(this.x, s.span.start.offset, s.object);
		const hold = this.x.helper('withSubject');
		const entered = dropsObjects(this.x, s.object) ? this.body.endObjects() : [];
		return [
			exprStmt(call(hold, [slot, subject])),
			...entered,
			...body,
			exprStmt(call(hold, [slot])),
		];
	}

	/** `Exit For`, `Exit Do`, `Exit Sub`, `Exit Function`, `Exit Property`. */
	exit(s: ExitStatement): Stmt[] {
		if (s.target === 'Sub' || s.target === 'Function' || s.target === 'Property') {
			return this.body.proc.exitStatement(s);
		}
		const kind = s.target === 'For' ? 'For' : 'Do';
		const frames = this.body.proc.breakables;
		for (let i = frames.length - 1; i >= 0; i--) {
			const f = frames[i];
			if (typeof f === 'object' && f.kind === kind) {
				if (i === frames.length - 1) return [{ kind: 'break', at: at(s.span) }];
				f.label ??= this.body.proc.label(kind === 'For' ? 'for' : 'do');
				return [{ kind: 'break', label: f.label, at: at(s.span) }];
			}
		}
		return this.body.untranslated(s, `Exit ${s.target} outside a ${s.target} loop`);
	}
}
