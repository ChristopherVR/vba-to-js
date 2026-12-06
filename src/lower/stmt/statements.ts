// The statement lowerer: a dispatch table from statement kind to the lowerer class that owns it.
// Each entry either returns the statement's code (`JsStmt[]`, written to the sink with the line
// marker) or writes control flow to the sink itself. To add a statement, add its entry here and
// a method in the class it belongs to (see docs/architecture.md).
import type { Statement } from 'vba-interpreter/lang';
import { exprStmt, lit, rtCall } from '../../ir/build';
import type { JsStmt } from '../../ir/nodes';
import { locate, LowerError } from '../errors';
import type { Lowering } from '../lowering';
import { AssignmentLowerer } from './assign';
import { endStatement, lineStmt, type StatementScope } from './context';
import { ControlLowerer } from './control';
import { JumpLowerer } from './jumps';
import { LoopLowerer } from './loops';
import { MiscLowerer } from './misc';
import type { FlowSink } from './sink';

/** Returns code, or undefined when it wrote control flow to the sink itself. */
type Handler<K extends Statement['kind']> = (s: Extract<Statement, { kind: K }>) => JsStmt[] | void;
type HandlerTable = { readonly [K in Statement['kind']]: Handler<K> };

/** Statements that write control flow to the sink (their line marker goes first, on its own). */
const FLOW = new Set<Statement['kind']>([
	'If',
	'SelectCase',
	'With',
	'For',
	'ForEach',
	'DoLoop',
	'While',
]);
/** Statements that cannot fail and need no line marker. */
const NO_LINE = new Set<Statement['kind']>([
	'Label',
	'GoTo',
	'GoSub',
	'Exit',
	'VariableDeclaration',
	'ConstDeclaration',
	'AttributeStatement',
]);

const raise445 = (): JsStmt[] => [exprStmt(rtCall('raise', lit(445)))];
const nothing = (): JsStmt[] => [];

export class StatementLowerer implements StatementScope {
	readonly assignments: AssignmentLowerer;
	private readonly table: HandlerTable;

	constructor(
		readonly L: Lowering,
		readonly sink: FlowSink,
	) {
		this.assignments = new AssignmentLowerer(L);
		const control = new ControlLowerer(this);
		const loops = new LoopLowerer(this);
		const jumps = new JumpLowerer(this);
		const misc = new MiscLowerer(this);
		this.table = {
			Assignment: (s) => this.assignments.lower(s),
			Call: (s) => [exprStmt(L.calls.statement(s, s.callee, s.args))],
			If: (s) => control.if(s),
			SelectCase: (s) => control.selectCase(s),
			With: (s) => control.with(s),
			Exit: (s) => control.exit(s),
			For: (s) => loops.for(s),
			ForEach: (s) => loops.forEach(s),
			DoLoop: (s) => loops.doLoop(s),
			While: (s) => loops.while(s),
			Label: (s) => jumps.label(s),
			GoTo: (s) => jumps.goTo(s),
			GoSub: (s) => jumps.goTo(s),
			Return: (s) => jumps.ret(s),
			OnGoTo: (s) => jumps.onGoTo(s),
			OnError: (s) => jumps.onError(s),
			Resume: (s) => jumps.resume(s),
			Stop: () => [exprStmt(rtCall('stop'))],
			End: () => [exprStmt(rtCall('end'))],
			ReDim: (s) => misc.reDim(s),
			Erase: (s) => misc.erase(s),
			RaiseEvent: (s) => misc.raiseEvent(s),
			MidAssignment: (s) => misc.midAssignment(s),
			LSet: (s) => misc.lset(s),
			RSet: (s) => misc.lset(s),
			Error: (s) => misc.error(s),
			Print: (s) => misc.print(s),
			Name: raise445,
			Open: raise445,
			Close: raise445,
			Input: raise445,
			LineInput: raise445,
			Write: raise445,
			Get: raise445,
			Put: raise445,
			Seek: raise445,
			Lock: raise445,
			Unlock: raise445,
			Width: raise445,
			// Declarations take effect at procedure entry (locals are initialised in the prologue).
			VariableDeclaration: nothing,
			ConstDeclaration: nothing,
			AttributeStatement: nothing,
			InvalidStatement: (s) => {
				throw new LowerError('Invalid statement', s.span);
			},
		};
	}

	body(statements: readonly Statement[]): void {
		for (const s of statements) this.statement(s);
	}

	statement(s: Statement): void {
		locate(s.span, () => this.lowerStatement(s));
	}

	private lowerStatement(s: Statement): void {
		if (NO_LINE.has(s.kind)) {
			(this.table[s.kind] as Handler<typeof s.kind>)(s as never);
			return;
		}
		const line = lineStmt(this, s);
		const pins = this.L.ctx.pins;
		if (FLOW.has(s.kind)) {
			if (line.length > 0) this.sink.code(line);
			(this.table[s.kind] as Handler<typeof s.kind>)(s as never);
			const end = endStatement(this, pins);
			if (end.length > 0) this.sink.code(end);
			return;
		}
		const code = (this.table[s.kind] as Handler<typeof s.kind>)(s as never) ?? [];
		const end = endStatement(this, pins);
		if (code.length > 0 || end.length > 0) this.sink.code([...line, ...code, ...end]);
	}
}
