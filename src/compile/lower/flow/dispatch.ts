// Turns a flat instruction list into a dispatch loop: one `case` per instruction inside
// `for (;;) { try { switch ($pc) { ... } } catch ($e) { ... } }`. Fallthrough runs consecutive
// instructions; a jump sets `$pc` and continues the loop (a back-edge, where the limit check
// sits). The catch block applies the runtime's `On Error` transitions: Resume Next continues at
// the instruction after the failing one, a handler label jumps to the handler, otherwise the
// error propagates. Only procedures that use labels, jumps or On Error pay for this shape.
import {
	array,
	assign,
	bin,
	block,
	constStmt,
	continueStmt,
	exprStmt,
	ifStmt,
	internal,
	letStmt,
	lit,
	method,
	not,
	prop,
	returnStmt,
	rtCall,
	throwStmt,
	whileStmt,
} from '../../ir/build';
import type { JsExpr, JsStmt, JsSwitchCase } from '../../ir/nodes';
import {
	ACTION,
	AT,
	CAUGHT,
	DEPTH,
	DISPATCH,
	ERL,
	ERL_AT_ERROR,
	FAILED,
	GOSUB,
	GUARD,
	PIN_MARK,
	RUN_GUARD,
	HANDLER,
	ON_ERROR,
	PC,
} from '../internal';
import type { Instr, LabelName } from './instructions';

/** The deepest GoSub nesting allowed before error 28 (Out of stack space). */
export const MAX_GOSUB_DEPTH = 1024;

export class ControlFlowError extends Error {
	override readonly name = 'ControlFlowError';
}

export class ControlFlowLowerer {
	private readonly pcOf = new Map<LabelName, number>();

	constructor(
		private readonly instrs: readonly Instr[],
		/** Terminates what a trapped error dropped, before the program continues. */
		private readonly collect: readonly JsStmt[] = [],
	) {
		instrs.forEach((ins, i) => {
			if (ins.k === 'label') {
				if (this.pcOf.has(ins.name)) throw new ControlFlowError(`Duplicate label ${ins.name}`);
				this.pcOf.set(ins.name, i);
			}
		});
	}

	/**
	 * The procedure body: frame variables, then the dispatch loop. `exitValue` is what falling off
	 * the end returns (the Function's result variable, or nothing for a Sub).
	 */
	lower(exitValue: JsExpr | null): JsStmt[] {
		const cases: JsSwitchCase[] = this.instrs.map((ins, i) => ({
			test: lit(i),
			body: this.instr(ins, i),
		}));
		cases.push({ test: null, body: this.exit(exitValue) });
		const loopBody: JsStmt[] = [
			{
				k: 'try',
				block: [{ k: 'switch', discriminant: PC, cases }],
				param: CAUGHT,
				handler: this.handler(),
				finalizer: null,
			},
		];
		return [
			letStmt(PC, lit(0)),
			letStmt(AT, lit(0)),
			letStmt(FAILED, lit(0)),
			letStmt(HANDLER, lit(-1)),
			letStmt(ERL, lit(0)),
			letStmt(ERL_AT_ERROR, lit(0)),
			letStmt(GOSUB, array([])),
			letStmt(ON_ERROR, rtCall('oeState')),
			{ k: 'let', kind: 'const', id: PIN_MARK, init: prop(prop(GUARD, 'pins'), 'size') },
			whileStmt(lit(true), loopBody, DISPATCH),
		];
	}

	private pc(label: LabelName): number {
		const pc = this.pcOf.get(label);
		if (pc === undefined) throw new ControlFlowError(`Label not defined: ${label}`);
		return pc;
	}

	/** `$pc = target; continue $loop;` */
	private goto(target: JsExpr): JsStmt[] {
		return [exprStmt(assign(PC, target)), continueStmt(DISPATCH)];
	}

	/** Goes on after the instruction that failed, or after the loops that end on its line. */
	private after(failed: JsExpr): JsStmt[] {
		const next = exprStmt(assign(PC, bin('+', failed, lit(1))));
		const left = this.instrs.flatMap((ins, i) =>
			ins.k === 'left'
				? [ifStmt(bin('===', PC, lit(i)), [exprStmt(assign(PC, lit(this.pc(ins.target))))])]
				: [],
		);
		return [next, ...left];
	}

	/** A For Each that the jump leaves keeps its array locked until it runs again. */
	private jump(label: LabelName): JsStmt[] {
		return this.goto(lit(this.pc(label)));
	}

	private at(i: number): JsStmt {
		return exprStmt(assign(AT, lit(i)));
	}

	private instr(ins: Instr, i: number): JsStmt[] {
		switch (ins.k) {
			case 'code':
				return [this.at(i), ...ins.body];
			case 'label':
				return ins.lineNumber === undefined ? [] : [exprStmt(assign(ERL, lit(ins.lineNumber)))];
			case 'jump':
				return this.jump(ins.target);
			case 'left':
				return [];
			case 'branch':
				return [this.at(i), ifStmt(not(ins.test), this.goto(lit(this.pc(ins.whenFalse))))];
			case 'next':
				return [this.at(i), ...ins.update, ifStmt(ins.test, this.goto(lit(this.pc(ins.top))))];
			case 'gosub':
				return [
					this.at(i),
					ifStmt(bin('>=', prop(GOSUB, 'length'), lit(MAX_GOSUB_DEPTH)), [
						exprStmt(rtCall('gosubDeep', ON_ERROR)),
					]),
					exprStmt(method(GOSUB, 'push', lit(i + 1))),
					...this.jump(ins.target),
				];
			case 'return':
				return [
					this.at(i),
					ifStmt(bin('===', prop(GOSUB, 'length'), lit(0)), [exprStmt(rtCall('raise', lit(3)))]),
					...this.goto(method(GOSUB, 'pop')),
				];
			case 'ongoto':
				return this.onGoTo(ins, i);
			case 'onerror':
				return this.onError(ins, i);
			case 'resume':
				return this.resume(ins, i);
			case 'exit':
				return this.exit(ins.value);
		}
	}

	private onGoTo(ins: Extract<Instr, { k: 'ongoto' }>, i: number): JsStmt[] {
		// Each selector is evaluated and Let-coerced to Integer once, even on fallthrough.
		const selector = internal('$branch');
		const body: JsStmt[] = [constStmt(selector, ins.selector)];
		// VBA: 0 or more than the list falls through; negative or above 255 is error 5.
		body.push(
			ifStmt(bin('||', bin('<', selector, lit(0)), bin('>', selector, lit(255))), [
				exprStmt(rtCall('raise', lit(5))),
			]),
		);
		ins.targets.forEach((t, n) => {
			const jump = ins.gosub
				? [exprStmt(method(GOSUB, 'push', lit(i + 1))), ...this.jump(t)]
				: this.jump(t);
			body.push(ifStmt(bin('===', selector, lit(n + 1)), jump));
		});
		return [this.at(i), block(body)];
	}

	private onError(ins: Extract<Instr, { k: 'onerror' }>, i: number): JsStmt[] {
		// Every On Error statement clears Err and Erl.
		const start = [this.at(i), exprStmt(assign(ERL_AT_ERROR, lit(0)))];
		switch (ins.mode) {
			case 'goto': {
				const target = ins.target ?? '';
				return [
					...start,
					exprStmt(assign(HANDLER, lit(this.pc(target)))),
					exprStmt(rtCall('onErrorSet', ON_ERROR, lit('label'), lit(target))),
				];
			}
			case 'next':
				return [...start, exprStmt(rtCall('onErrorSet', ON_ERROR, lit('next')))];
			case 'goto0':
				return [...start, exprStmt(rtCall('onErrorSet', ON_ERROR, lit('goto0')))];
			case 'clear':
				return [...start, exprStmt(rtCall('onErrorClear', ON_ERROR))];
		}
	}

	private resume(ins: Extract<Instr, { k: 'resume' }>, i: number): JsStmt[] {
		// Resuming clears Err and Erl.
		const leave = [
			this.at(i),
			exprStmt(rtCall('resume', ON_ERROR)),
			exprStmt(assign(ERL_AT_ERROR, lit(0))),
		];
		switch (ins.mode) {
			case 'retry':
				return [...leave, ...this.goto(FAILED)];
			case 'next':
				return [...leave, ...this.after(FAILED), continueStmt(DISPATCH)];
			case 'label':
				return [...leave, ...this.jump(ins.target ?? '')];
		}
	}

	private exit(value: JsExpr | null): JsStmt[] {
		return [exprStmt(rtCall('leaveFrame', ON_ERROR)), returnStmt(value)];
	}

	/** The catch block: restore the call depth, then apply On Error. */
	private handler(): JsStmt[] {
		const action = ACTION;
		return [
			exprStmt(method(RUN_GUARD, 'fail', CAUGHT, DEPTH)),
			// What the failed statement (and the frames it left) borrowed is given back.
			exprStmt(method(prop(GUARD, 'pins'), 'unpin', PIN_MARK)),
			{ k: 'let', kind: 'const', id: action, init: rtCall('onError', ON_ERROR, CAUGHT) },
			// Erl reports the line of this error, whatever lines the handler passes later.
			exprStmt(assign(ERL_AT_ERROR, ERL)),
			ifStmt(bin('===', action, lit('next')), [
				...this.collect,
				...this.after(AT),
				continueStmt(DISPATCH),
			]),
			ifStmt(bin('===', action, lit('handler')), [
				...this.collect,
				exprStmt(assign(FAILED, AT)),
				...this.goto(HANDLER),
			]),
			throwStmt(CAUGHT),
		];
	}
}
