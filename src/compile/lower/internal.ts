// The fixed internal identifiers generated code uses. Each starts with `$`, which no mangled VBA
// name does, so they never collide with user names.
import { internal } from '../ir/build';

export const RT = internal('$');
/** The program's run slot (`RunSlot`): the current run's guard, the line index, `park`. */
export const GUARD = internal('$c');
/** The current run's `LimitGuard`, read once on procedure entry. */
export const RUN_GUARD = internal('$g');
/** A procedure's call depth on entry, restored when a handler traps an error. */
export const DEPTH = internal('$d');
/** The owner of the locals' address keys (`$.fk()`), in a program that uses VarPtr. */
export const FRAME = internal('$fk');
/** The instance a class or document module procedure runs on. */
export const ME = internal('$me');
/** The activation's debugger frame, in a program compiled with a debugger. */
export const DEBUG_FRAME = internal('$df');
/** Scratch slot for conditional awaits. */
export const AWAIT_SLOT = internal('$w');
/** Dispatch-mode state: next instruction, current instruction, failing instruction. */
export const PC = internal('$pc');
export const AT = internal('$at');
export const FAILED = internal('$ef');
/** The handler's instruction, set by `On Error GoTo label`. */
export const HANDLER = internal('$h');
/** The procedure's `On Error` state. */
export const ON_ERROR = internal('$st');
/** The caught exception. */
export const CAUGHT = internal('$e');
/** The GoSub return stack. */
export const GOSUB = internal('$gs');
/** The last line number passed. */
export const ERL = internal('$erl');
/** The line number of the most recent trapped error (`Erl`), captured when it is caught. */
export const ERL_AT_ERROR = internal('$erx');
/** The label of the dispatch loop. */
export const DISPATCH = internal('$loop');
/** The `On Error` action a trapped exception takes. */
export const ACTION = internal('$act');
/** A return value computed before the call depth is restored. */
export const RESULT = internal('$r');
/** The run's borrow count on entry: a trapped error gives back what the failed statement borrowed. */
export const PIN_MARK = internal('$pm');
/** The run's termination queue (`$c.q`), read once on entry of a procedure that counts objects. */
export const QUEUE = internal('$q');
/** The queue position on entry: a statement collects only what its frame queued since. */
export const QUEUE_MARK = internal('$m');
/** The temporary objects the caller gave the procedure, held until it leaves. */
export const HELD_ARGS = internal('$ha');
/** A return value computed before the locals are released. */
export const RETURNED = internal('$rv');
/** The exception leaving a procedure that counts objects. */
export const THROWN = internal('$x');
