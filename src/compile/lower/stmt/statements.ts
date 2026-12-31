// The statement lowerer: a dispatch table from statement kind to the lowerer class that owns it.
// Each entry either returns the statement's code (`JsStmt[]`, written to the sink with the line
// marker) or writes control flow to the sink itself. To add a statement, add its entry here and
// a method in the class it belongs to (see docs/architecture.md).
import type { Statement } from 'vba-interpreter/lang';
import { exprStmt, rtCall } from '../../ir/build';
import type { JsStmt } from '../../ir/nodes';
import { pauseAfter, pauseBefore } from '../debug';
import { locate, LowerError } from '../errors';
import type { Lowering } from '../lowering';
import { AssignmentLowerer } from './assign';
import { endStatement, lineStmt, type StatementScope } from './context';
import { ControlLowerer } from './control';
import { FileLowerer } from './files';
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

/** Statements that pause for a debugger at each evaluation of their condition instead. */
const CONDITIONAL = new Set<Statement['kind']>(['If', 'DoLoop', 'While']);
/** Jumps: they pause as statements, though nothing else marks them. */
const JUMPS = new Set<Statement['kind']>(['GoTo', 'GoSub', 'Exit']);
/** Statements that write one instruction to a flat sink instead of returning code. */
const INSTRUCTIONS = new Set<Statement['kind']>(['Return', 'OnGoTo', 'OnError', 'Resume']);

const nothing = (): JsStmt[] => [];

/** Loops leave the loops around them when their own end fails (`LoopSpec.leaves`). */
const LOOPS: ReadonlySet<Statement['kind']> = new Set(['For', 'ForEach', 'DoLoop', 'While']);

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
		const files = new FileLowerer(this);
		this.table = {
			Assignment: (s) => L.order.store(s.target, s.value, () => this.assignments.lower(s)),
			Call: (s) =>
				L.order.called(s, s.callee, s.args, () => [
					exprStmt(L.calls.statement(s, s.callee, s.args)),
				]),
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
			Return: () => jumps.ret(),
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
			Print: (s) => (s.channel === 'file' ? files.print(s) : misc.print(s)),
			Name: (s) => files.name(s),
			Open: (s) => files.open(s),
			Close: (s) => files.close(s),
			Input: (s) => files.input(s),
			LineInput: (s) => files.lineInput(s),
			Write: (s) => files.write(s),
			Get: (s) => files.get(s),
			Put: (s) => files.put(s),
			Seek: (s) => files.seek(s),
			Lock: (s) => files.lock(s),
			Unlock: (s) => files.lock(s),
			Width: (s) => files.width(s),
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
		const { ctx } = this.L;
		const outer = ctx.statement;
		ctx.statement = s;
		locate(s.span, () => this.lowerStatement(s));
		const leaves = ctx.program.leaves.get(s);
		if (leaves && !LOOPS.has(s.kind)) this.sink.leaves(leaves);
		ctx.statement = outer;
	}

	private lowerStatement(s: Statement): void {
		const { ctx } = this.L;
		if (NO_LINE.has(s.kind)) {
			const pause = JUMPS.has(s.kind) ? pauseBefore(ctx, s) : [];
			if (pause.length > 0) this.sink.code(pause);
			(this.table[s.kind] as Handler<typeof s.kind>)(s as never);
			return;
		}
		const line = lineStmt(this, s);
		const pins = ctx.pins;
		const pause = CONDITIONAL.has(s.kind) ? [] : pauseBefore(ctx, s, s.kind === 'Stop');
		if (FLOW.has(s.kind)) {
			if (line.length > 0) this.sink.code(line);
			if (pause.length > 0) this.sink.lead(pause);
			(this.table[s.kind] as Handler<typeof s.kind>)(s as never);
			const end = endStatement(this, pins);
			if (end.length > 0) this.sink.code(end);
			return;
		}
		if (pause.length > 0 && INSTRUCTIONS.has(s.kind)) this.sink.code(pause.splice(0));
		const code = (this.table[s.kind] as Handler<typeof s.kind>)(s as never) ?? [];
		const end = endStatement(this, pins, s.kind === 'Call' ? pauseAfter(ctx) : []);
		if (code.length > 0 || end.length > 0) this.sink.code([...line, ...pause, ...code, ...end]);
	}
}
