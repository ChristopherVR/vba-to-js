// The flat instruction list a procedure is lowered to when it needs unstructured control flow
// (labels, GoTo, GoSub, On GoTo, On Error, Resume). Structured statements are flattened into
// labels and branches first; `ControlFlowLowerer` then turns the list into a dispatch loop.
import type { JsExpr, JsId, JsStmt } from '../../ir/nodes';

/** A position in the instruction list that jumps can name (a VBA label or a synthetic one). */
export type LabelName = string;

export type Instr =
	/** Ordinary statements; an error inside them resumes (`Resume Next`) at the next instruction. */
	| { readonly k: 'code'; readonly body: readonly JsStmt[]; readonly line: number }
	/** A jump target. `lineNumber` is set for a VBA line number (what `Erl` reports). */
	| { readonly k: 'label'; readonly name: LabelName; readonly lineNumber?: number }
	| { readonly k: 'jump'; readonly target: LabelName }
	/** `if (!test) goto whenFalse`; an error in `test` under Resume Next falls into the true path. */
	| {
			readonly k: 'branch';
			readonly test: JsExpr;
			readonly whenFalse: LabelName;
			readonly line: number;
	  }
	/**
	 * A For loop's `Next`: `update`, then `if (test) goto top` (`Loop While` and `Loop Until` have no
	 * update). One instruction, so an error in the
	 * increment or the test (an overflow) under Resume Next resumes after the loop, as in VBA.
	 */
	| {
			readonly k: 'next';
			readonly update: readonly JsStmt[];
			readonly test: JsExpr;
			readonly top: LabelName;
			readonly line: number;
	  }
	| { readonly k: 'gosub'; readonly target: LabelName; readonly line: number }
	/** VBA `Return` (from GoSub). */
	| { readonly k: 'return'; readonly line: number }
	/** `On n GoTo a, b` / `On n GoSub a, b`; `selector` is a raw Long (already converted). */
	| {
			readonly k: 'ongoto';
			readonly selector: JsExpr;
			readonly targets: readonly LabelName[];
			readonly gosub: boolean;
			readonly line: number;
	  }
	| {
			readonly k: 'onerror';
			readonly mode: 'goto' | 'next' | 'goto0' | 'clear';
			readonly target?: LabelName;
			readonly line: number;
	  }
	| {
			readonly k: 'resume';
			readonly mode: 'retry' | 'next' | 'label';
			readonly target?: LabelName;
			readonly line: number;
	  }
	/** Leaves the procedure (`Exit Sub`, `End Function`), returning `value`. */
	| { readonly k: 'exit'; readonly value: JsExpr | null };

/** The cursor of a For Each loop, whose code lies between two labels. */
export interface HeldCursor {
	readonly id: JsId;
	readonly from: LabelName;
	readonly to: LabelName;
}

/** Builds an instruction list and mints synthetic labels. */
export class InstrBuilder {
	readonly list: Instr[] = [];
	/** For Each loops whose cursor holds a Variant: a jump out of one lets go of it. */
	readonly cursors: HeldCursor[] = [];
	private next = 0;

	/** A fresh synthetic label name (VBA labels cannot contain `#`). */
	fresh(hint = 'L'): LabelName {
		return `#${hint}${this.next++}`;
	}

	push(i: Instr): this {
		this.list.push(i);
		return this;
	}

	code(body: readonly JsStmt[], line: number): this {
		return body.length === 0 ? this : this.push({ k: 'code', body, line });
	}

	label(name: LabelName, lineNumber?: number): this {
		return this.push(
			lineNumber === undefined ? { k: 'label', name } : { k: 'label', name, lineNumber },
		);
	}

	jump(target: LabelName): this {
		return this.push({ k: 'jump', target });
	}

	branch(test: JsExpr, whenFalse: LabelName, line: number): this {
		return this.push({ k: 'branch', test, whenFalse, line });
	}
}
