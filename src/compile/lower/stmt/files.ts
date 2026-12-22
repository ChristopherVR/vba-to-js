// The file statements: `Open`, `Close`, `Print #`, `Write #`, `Input #`, `Line Input #`, `Get`,
// `Put`, `Seek`, `Lock`, `Unlock`, `Width #` and `Name`. Each evaluates its operands in source
// order and calls the runtime glue (`rt/files.ts`), which runs the runtime's shared file
// functions over the session's platform, so both executors read and write files the same way.
// What the runtime cannot see from a value (whether a variable is a Variant, its `String * n`
// length, how `Input #` types a field) comes from the declared types, through the same
// `recordShapeOf` and `inputKindOf` the interpreter uses. `Open`, `Close` and `Name` may wait on
// the platform (their procedures are async, see analysis.ts); the rest are synchronous.
import type {
	CloseStatement,
	Expression,
	GetPutStatement,
	InputStatement,
	LineInputStatement,
	LockStatement,
	NameStatement,
	OpenStatement,
	PrintStatement,
	SeekStatement,
	WidthStatement,
	WriteStatement,
} from 'vba-interpreter/lang';
import { inputKindOf, recordShapeOf } from 'vba-interpreter/exec';
import { array, exprStmt, lit, rtCall } from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import type { StatementScope } from './context';
import { outputParts } from './output';

export class FileLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	/** An operand, read for its simple value (an object gives its default member). */
	private operand(e: Expression): JsExpr {
		return this.L.simpleValue(e);
	}

	private optional(e: Expression | null): JsExpr {
		return e ? this.operand(e) : lit(undefined);
	}

	/** A runtime call that may wait on the platform. */
	private waiting(call: JsExpr): JsStmt[] {
		return [exprStmt(this.L.settle(call))];
	}

	open(s: OpenStatement): JsStmt[] {
		const args = [this.operand(s.path), lit(s.mode), lit(s.access), this.operand(s.fileNumber)];
		if (s.recordLength) args.push(this.operand(s.recordLength));
		return this.waiting(rtCall('fOpen', ...args));
	}

	close(s: CloseStatement): JsStmt[] {
		return this.waiting(rtCall('fClose', array(s.fileNumbers.map((e) => this.operand(e)))));
	}

	print(s: PrintStatement): JsStmt[] {
		const n = this.operand(s.fileNumber as Expression);
		return [exprStmt(rtCall('fPrint', n, array(outputParts(this.L, s.items))))];
	}

	write(s: WriteStatement): JsStmt[] {
		const n = this.operand(s.fileNumber);
		const values = s.items.flatMap((i) => (i.value ? [this.operand(i.value)] : []));
		// A list that ends with a separator leaves the line open.
		const newline = (s.items.at(-1)?.separator ?? null) === null;
		return [exprStmt(rtCall('fWrite', n, array(values), lit(newline)))];
	}

	input(s: InputStatement): JsStmt[] {
		const n = this.operand(s.fileNumber);
		const kinds = s.targets.map((t) => lit(inputKindOf(this.L.typeOf(t))));
		const targets = s.targets.map((t) => this.L.calls.args.reference(t));
		return [exprStmt(rtCall('fInput', n, array(kinds), array(targets)))];
	}

	lineInput(s: LineInputStatement): JsStmt[] {
		const n = this.operand(s.fileNumber);
		return [exprStmt(rtCall('fLine', n, this.L.calls.args.reference(s.target)))];
	}

	get(s: GetPutStatement): JsStmt[] {
		const n = this.operand(s.fileNumber);
		const record = this.optional(s.recordNumber);
		const target = this.L.calls.args.reference(s.target);
		return [exprStmt(rtCall('fGet', n, record, target, ...this.shape(s.target)))];
	}

	put(s: GetPutStatement): JsStmt[] {
		const n = this.operand(s.fileNumber);
		const record = this.optional(s.recordNumber);
		const value = this.L.value(s.target);
		return [exprStmt(rtCall('fPut', n, record, value, ...this.shape(s.target)))];
	}

	seek(s: SeekStatement): JsStmt[] {
		const n = this.operand(s.fileNumber);
		return [exprStmt(rtCall('fSeek', n, this.operand(s.position)))];
	}

	/** `Lock` and `Unlock`: the range is evaluated and checked, though nothing is locked. */
	lock(s: LockStatement): JsStmt[] {
		const n = this.operand(s.fileNumber);
		return [exprStmt(rtCall('fLock', n, this.optional(s.from), this.optional(s.to)))];
	}

	width(s: WidthStatement): JsStmt[] {
		const n = this.operand(s.fileNumber);
		return [exprStmt(rtCall('fWidth', n, this.operand(s.width)))];
	}

	name(s: NameStatement): JsStmt[] {
		return this.waiting(rtCall('fName', this.operand(s.oldPath), this.operand(s.newPath)));
	}

	/**
	 * The record shape of a Get/Put variable, as the glue's last arguments: whether it is a
	 * Variant, and its `String * n` length when it has one.
	 */
	private shape(target: Expression): JsExpr[] {
		const t = this.L.typeOf(target);
		const { variant } = recordShapeOf(t);
		const fixed = t.kind === 'scalar' && t.fixedLength ? [this.L.raw(t.fixedLength, 3)] : [];
		return [lit(variant), ...fixed];
	}
}
