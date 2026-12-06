// The fixed internal identifiers generated code uses. Each starts with `$`, which no mangled VBA
// name does, so they never collide with user names.
import { internal } from '../ir/build';

export const RT = internal('$');
/** The execution guard (`ExecGuard`): step and depth counters. */
export const GUARD = internal('$c');
/** A procedure's call depth on entry, restored when a handler traps an error. */
export const DEPTH = internal('$d');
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
