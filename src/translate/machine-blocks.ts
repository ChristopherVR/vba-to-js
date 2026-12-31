// Only procedures with jumps into a block or nonlocal error recovery need
// these states. Keep them in source order so ordinary execution falls through.
import type { Statement, Expression } from 'vba-interpreter/lang';
import { walksCopy } from '../order/left-loops';
import { convertsBound } from './for-bounds';
import {
	assign,
	binary,
	call,
	exprStmt,
	id,
	lit,
	member,
	str,
	type Expr,
	type Stmt,
} from '../ts/ast';
import type { BodyTranslator } from './body';
import { isLoopUntil } from './loops';
import { declaredClasses } from './coerce';
import { BLOCKS } from './comments';
import { at } from './context';
import { eachMode, noElement, walksItself } from './each-end';
import { isHelper } from './held';
import { dropsObjects, endTest, heldCollection, holdsObject, subjectSlot } from './lifetime';
import { variantExpr } from './numeric-variant';

interface Step {
	readonly name: string;
	readonly body: Stmt[];
	readonly following?: string;
	readonly line?: number;
}

/** A loop: the state past its end, where a statement on its line that fails goes on. */
interface Turn {
	past?: string;
}

export class MachineBlocks {
	readonly steps: Step[] = [];
	readonly declarations: Stmt[] = [];
	/** The loops around the statement being written, outermost first. */
	private readonly turns: Turn[] = [];
	private readonly exits: { kind: 'For' | 'Do'; target: string }[] = [];
	private serial = 0;
	private slots = 0;
	private storage?: Expr;
	cleanup?: Stmt;

	constructor(
		private readonly body: BodyTranslator,
		private readonly go: (target: string) => Stmt[],
		private readonly saveReturn: (s: Statement, to: string) => void,
	) {}

	private get x() {
		return this.body.x;
	}

	private get flow(): Expr {
		if (!this.storage) {
			const name = this.body.proc.fresh('flow', true);
			this.body.ctx.imports.reserveLocal(name);
			this.declarations.push({
				kind: 'var',
				keyword: 'const',
				name,
				init: call(this.x.helper('machineState')),
			});
			this.storage = id(name);
		}
		return this.storage;
	}

	private name(role = '') {
		return '@' + role + ++this.serial;
	}

	private step(name: string, body: Stmt[] = [], following?: string) {
		this.steps.push({ name, body, ...(following ? { following } : {}) });
	}

	/** A failed test falls through to the first statement of its body. */
	private branch(name: string, test: Expr, target: string, when = false, following?: string) {
		const on = when ? test : ({ kind: 'unary', op: '!', operand: test } as const);
		this.step(name, [{ kind: 'if', test: on, then: this.go(target) }], following);
	}

	list(statements: readonly Statement[]) {
		for (const s of statements) {
			const begin = this.steps.length;
			this.statement(s);
			const first = this.steps[begin]?.body[0];
			if (first && (first.kind === 'if' || first.kind === 'expr') && !first.at)
				this.steps[begin]!.body[0] = { ...first, at: at(s.span) };
		}
	}

	/** The comments before `offset`, as a step of their own: they stay where they are. */
	private remarks(offset: number) {
		const out: Stmt[] = [];
		this.body.leading(offset, 0, out);
		if (out.length) this.step(this.name(), out);
	}

	/** The statements of a block, with the comments up to where it ends. */
	private inside(statements: readonly Statement[], end: number) {
		this.list(statements);
		this.remarks(end);
	}

	private statement(s: Statement) {
		if (s.kind in BLOCKS || s.kind === 'If' || s.kind === 'Label') {
			this.remarks(s.span.start.offset);
		}
		switch (s.kind) {
			case 'Label':
				this.steps.push({
					name: s.label.name,
					body: [],
					...(s.label.isLineNumber ? { line: Number(s.label.name) } : {}),
				});
				return;
			case 'If':
			case 'SelectCase':
				return this.choices(s);
			case 'While':
			case 'DoLoop':
				return this.loop(s);
			case 'For':
				return this.counter(s);
			case 'ForEach':
				return this.each(s);
			case 'With':
				return this.withBlock(s);
			case 'Exit':
				for (let i = this.exits.length - 1; i >= 0; i--) {
					const loop = this.exits[i]!;
					if (loop.kind === s.target) {
						this.step(this.name('exit' + loop.kind), this.go(loop.target));
						return;
					}
				}
		}
		const ret =
			s.kind === 'GoSub' || (s.kind === 'OnGoTo' && s.gosub) ? this.name('return') : undefined;
		if (ret) this.saveReturn(s, ret);
		const body = this.body.list([s], s.span.end.offset);
		if (body.length) this.step(this.name(), body, this.left(s));
		if (ret) this.step(ret);
	}

	/** Where Resume Next goes when `s` fails, if its loop ends on its line. */
	private left(s: Statement): string | undefined {
		const loops = this.body.ctx.leaves.get(s);
		const turn = loops ? this.turns.at(-loops) : undefined;
		return turn && (turn.past ??= this.name('past'));
	}

	/** The statements of a loop. */
	private turn(s: Extract<Statement, { kind: 'For' | 'ForEach' | 'DoLoop' | 'While' }>): Turn {
		const turn: Turn = {};
		this.turns.push(turn);
		this.inside(s.body, s.span.end.offset);
		this.turns.pop();
		return turn;
	}

	/** Past the end of a loop: a For Each that was left there keeps its array locked. */
	private past(turn: Turn) {
		if (turn.past) this.step(turn.past);
	}

	private choices(s: Extract<Statement, { kind: 'If' | 'SelectCase' }>) {
		const select = s.kind === 'SelectCase';
		const end = this.name(select ? 'endSelect' : 'endIf');
		const branches = select ? s.cases : s.branches;
		const otherwise = s.elseBody ? this.name(select ? 'caseElse' : 'else') : end;
		const tests = branches.map((_, i) => this.name(select ? 'case' : i === 0 ? 'if' : 'elseIf'));
		const subject = select ? this.body.control.select.subject(s).value : undefined;
		let selected = subject;
		if (subject) {
			const slot: Expr = {
				kind: 'index',
				object: member(this.flow, 'selected'),
				index: lit(String(this.slots++)),
			};
			// An error in the selector skips the entire Select, unlike a Case test.
			this.step(
				this.name('select'),
				[
					exprStmt(
						assign(slot, endTest(this.x, subject.expr, s.kind === 'SelectCase' ? s.subject : null)),
					),
				],
				end,
			);
			this.body.ctx.waits?.like(slot, subject.expr);
			selected = { ...subject, expr: slot };
		}
		const selection = this.body.control.select;
		branches.forEach((branch, i) => {
			const test =
				branch.kind === 'IfBranch'
					? this.body.control.test(branch.condition)
					: branch.tests
							.map((t) => selection.test({ ...selected!, read: true }, t))
							.reduce((l, r) => binary('||', l, r));
			const next = tests[i + 1] ?? otherwise;
			this.branch(tests[i]!, test, next);
			this.inside(
				branch.body,
				branches[i + 1]?.span.start.offset ??
					this.body.elseStart(branch.body, branch.span.start.offset, s),
			);
			if (next !== end) this.step(this.name('join'), this.go(end));
		});
		if (s.elseBody) {
			this.step(otherwise);
			this.inside(s.elseBody, s.span.end.offset);
		}
		this.step(end, this.body.endObjects());
	}

	private loop(s: Extract<Statement, { kind: 'DoLoop' | 'While' }>) {
		const cond = s.kind === 'While' ? null : s.condition;
		const pre = cond?.position === 'pre';
		const post = cond?.position === 'post';
		const top = this.name(s.kind === 'While' ? 'while' : pre ? 'do' + cond.mode : 'do');
		const end = this.name(s.kind === 'While' ? 'endWhile' : 'endDo');
		if (s.kind === 'While') this.branch(top, this.body.control.test(s.condition), end);
		else if (pre)
			this.branch(top, this.body.control.test(cond.expression), end, cond.mode === 'Until');
		else this.step(top);
		if (s.kind === 'DoLoop') this.exits.push({ kind: 'Do', target: end });
		const turn = this.turn(s);
		if (s.kind === 'DoLoop') this.exits.pop();
		if (post)
			this.branch(
				this.name('loop' + cond.mode),
				this.body.control.test(cond.expression, !isLoopUntil(cond)),
				top,
				cond.mode === 'While',
				this.left(s),
			);
		else this.step(this.name(s.kind === 'While' ? 'wend' : 'loop'), this.go(top));
		this.step(end, this.body.endObjects());
		this.past(turn);
	}

	private counter(s: Extract<Statement, { kind: 'For' }>) {
		const end = this.name('endFor');
		const first = this.name('body');
		const slot = lit(String(this.slots++));
		const type = this.x.typeOf(s.counter);
		const typed = type.kind === 'scalar' && !this.body.ctx.module.basic;
		// Each bound is converted before the next one is evaluated.
		const bound = (e: Expression) => {
			const value = this.x.order.alone(e, () => variantExpr(this.x, e));
			return typed && convertsBound(this.body, e, type)
				? call(this.x.helper('loopBound'), [value, str(type.name)])
				: value;
		};
		const begin = call(member(this.flow, 'begin'), [
			slot,
			this.x.calls.args.refs.reference(s.counter),
			str(type.kind === 'scalar' ? type.name : 'Variant'),
			bound(s.start),
			bound(s.end),
			...(s.step ? [bound(s.step)] : []),
		]);
		this.branch(this.name('for'), endTest(this.x, begin, s.start, s.end, s.step), end);
		this.step(first);
		this.exits.push({ kind: 'For', target: end });
		const turn = this.turn(s);
		this.exits.pop();
		this.branch(
			this.name(s.nextCounter ? 'nextNamed' : 'next'),
			call(member(this.flow, 'advance'), [
				slot,
				...(typed
					? [
							this.x.calls.args.refs.reference(s.counter),
							str(type.name),
							...(s.step ? [lit('true')] : []),
						]
					: []),
			]),
			first,
			true,
			this.left(s),
		);
		this.step(end, this.body.endObjects());
		this.past(turn);
	}

	private vacant(slot: Expr, value: Expr): Expr {
		const out = call(member(this.flow, 'vacant'), [slot, value]);
		this.body.ctx.waits?.like(out, value);
		return out;
	}

	private each(s: Extract<Statement, { kind: 'ForEach' }>) {
		const end = this.name('endEach');
		const fetch = this.name('fetch');
		const first = this.name('body');
		const slot = lit(String(this.slots++));
		const close = () => exprStmt(call(member(this.flow, 'closeEach'), [slot]));
		this.cleanup ??= exprStmt(call(member(this.flow, 'closeAll')));
		const { source, release } = heldCollection(this.x, s);
		const { bound, module } = this.body.ctx;
		const copies = !module.basic && walksCopy(bound, s.collection);
		// What the loop goes over is checked before it replaces what the loop held.
		const checked =
			copies && isHelper(this.x, source, 'withSubject') && source.args.length === 3
				? {
						...source,
						args: source.args.map((a, i) => (i === 1 ? this.vacant(slot, a) : a)),
					}
				: source;
		// A jump back to the header ends the previous walk of an object before the collection
		// expression executes, and that of an array after it. A retry in the body retains it.
		this.step(this.name('each'), [
			// A collection that cannot be evaluated leaves a loop that runs its body once.
			exprStmt(call(member(this.flow, 'closeEach'), [slot, copies ? str('copy') : lit('true')])),
			exprStmt(
				call(member(this.flow, 'openEach'), [
					slot,
					checked,
					...(walksItself(this.x, s) ? [] : eachMode(this.body, s)),
				]),
			),
		]);
		const type = this.x.typeOf(s.element);
		// A variable declared as an object ends as Nothing and takes no other value.
		const held =
			type.kind === 'object' && !this.body.ctx.module.basic
				? [noElement(this.body, s), ...declaredClasses(this.x, type)]
				: [];
		const target = this.x.calls.args.refs.reference(s.element);
		// Nothing else in the loop can give its own array another value: the element is refused (10).
		const more = () =>
			call(member(this.flow, 'fetch'), [
				slot,
				walksItself(this.x, s) ? call(this.x.helper('lockedRef'), [target]) : target,
				...held,
			]);
		this.branch(fetch, more(), end);
		this.step(first);
		this.exits.push({ kind: 'For', target: end });
		const turn = this.turn(s);
		this.exits.pop();
		// An element the Next cannot store leaves the loop, so it is the Next that fetches it.
		const next = this.name(s.nextCounter ? 'nextEachNamed' : 'nextEach');
		this.branch(next, more(), first, true, this.left(s));
		this.step(end, [close(), ...release, ...this.body.endObjects()]);
		this.past(turn);
	}

	private withBlock(s: Extract<Statement, { kind: 'With' }>) {
		const name = this.body.proc.fresh('subject', true);
		this.body.ctx.imports.reserveLocal(name);
		const record = this.x.typeOf(s.object).kind === 'udt';
		// A jump or a failed With enters the block without a subject: error 91.
		const none = this.x.helper('Nothing');
		this.declarations.push({
			kind: 'var',
			keyword: 'let',
			name,
			type: this.body.ctx.imports.type('Variant'),
			init: none,
		});
		// Records keep a storage reference. Objects keep the selected instance
		// even if the original variable changes before Resume or End With.
		let subject = record ? this.x.calls.args.refs.reference(s.object) : this.x.expr(s.object);
		// An element that is not there fails here, not in the block.
		if (isHelper(this.x, subject, 'refItem'))
			subject = call(this.x.helper('refMidItem'), subject.args);
		const alias = record ? member(id(name), 'value') : id(name);
		this.body.ctx.waits?.like(alias, subject);
		this.body.proc.withs.set(s, alias);
		const begin = [exprStmt(assign(id(name), subject))];
		const end = [exprStmt(assign(id(name), none))];
		if (this.body.proc.objectSlots && holdsObject(this.x.typeOf(s.object))) {
			const slot = subjectSlot(this.x, s.span.start.offset, s.object);
			const hold = this.x.helper('withSubject');
			begin.push(exprStmt(call(hold, [slot, alias])));
			if (dropsObjects(this.x, s.object)) begin.push(...this.body.endObjects());
			end.push(exprStmt(call(hold, [slot])));
		}
		this.step(this.name(record ? 'withRecord' : 'with'), begin);
		this.inside(s.body, s.span.end.offset);
		this.step(this.name('endWith'), [...end, ...this.body.endObjects()]);
	}
}
