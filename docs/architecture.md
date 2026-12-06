# Architecture

`vba-to-js` turns VBA modules into one JavaScript program that calls the `vba-interpreter`
runtime, then runs it in a sandbox. It is the second executor behind the shared contract
(`vba-interpreter/exec`): `compileProgram(options)` returns a `VbaProgram` with the same
`procedures()`, `run()`, `fireEvent()`, `diagnostics` and `dispose()` as the interpreter's
`createInterpreter`, so a host swaps one for the other. `compileToSource(options)` returns the
JavaScript text instead.

## Pipeline: from source to running code

```
VBA text --lang--> AST --semantic--> BoundProgram --lower--> IR --emit--> JS text
         --load: SandboxValidator--> new Function('$', text)($ = frozen runtime facade)
```

1. **Parse and bind** (`pipeline/compile.ts`, all in `vba-interpreter`): `bindProgram` parses every
   module and resolves every name, call and `With` block; its diagnostics become the program's.
   This package never resolves names itself: when the bound model lacks a fact, add it to
   `vba-interpreter/semantic`.
2. **Lower** (`lower/`): `Compiler` walks the bound modules and produces IR (`ir/nodes.ts`), a
   small JavaScript-shaped tree. Unsupported constructs lower to code raising the VBA error a user
   would recognise (445, 51), never to a silent no-op. A `LowerError` becomes a diagnostic at the
   span of the innermost statement, procedure, constant or type being lowered. A module with
   compile errors (the binder's or the lowering's) is emitted as stubs that raise
   `VbaCompileError`, so procedures that do not reach it still run (`canRun`, the shared
   `CompileGate` of `vba-interpreter/exec`).
3. **Emit** (`emit/`): `JsEmitter` prints the IR. It refuses any identifier, property or runtime
   member outside its allow-lists (`EmitError`, reported as a diagnostic, never run).
4. **Load** (`load/`): `SandboxValidator` parses the text (acorn) and checks it again; `SandboxLoader`
   evaluates it with `new Function('$', ...)`, the only evaluation in the package. The body
   registers its procedures, classes and module initialiser on the facade; `CompiledProgram`
   implements the contract over that registry.

## Layers

The compiler lives in `src/compile/`. One-way, enforced by `src/layers.test.ts` (which also rejects run-time import cycles):

| Layer      | Imports                   | Holds                                                                                                                                                            |
| ---------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `abi`      | -                         | What generated code and the runtime agree on: the facade member list (`RT_MEMBERS`), allowed properties, signature strings, library keys, interface-member names |
| `ir`       | -                         | The IR node types and builders                                                                                                                                   |
| `rt`       | `abi`                     | The runtime facade `$`: thin glue over `vba-interpreter/runtime`                                                                                                 |
| `lower`    | `abi`, `ir`               | Bound model to IR                                                                                                                                                |
| `emit`     | `abi`, `ir`               | IR to text, with the allow-lists                                                                                                                                 |
| `load`     | `abi`, `ir`, `emit`, `rt` | Validation, evaluation, `CompiledProgram`                                                                                                                        |
| `pipeline` | all of the above          | `compileProgram`, `compileToSource`                                                                                                                              |

`rt` is the only place that calls `vba-interpreter/runtime` value operations. When the runtime's
API changes, the glue changes and the generated code does not.

## Main classes

- `lower/compiler.ts` `Compiler`: orders constants and UDTs, compiles each module
  (`ModuleCompiler`) and procedure (`ProcedureCompiler`).
- `lower/analysis.ts` `ProgramAnalysis`: which procedures must be `async`, which ByRef parameters
  can travel by value, which classes are interfaces.
- `lower/signature.ts` `Signatures`: the native calling convention of each procedure.
- `lower/lowering.ts` `Lowering`: the per-procedure service every lowerer uses (`expr`, `value`,
  `raw`, `settle`, `memberName`).
- `lower/expr/*`: `ExpressionLowerer` dispatches by node kind to `NameLowerer` (bindings),
  `OperatorLowerer`, `CallLowerer` (+ `ArgumentLowerer`) and the object helpers.
- `lower/stmt/*`: `StatementLowerer` dispatches to `AssignmentLowerer`, the control, loop, jump
  and misc lowerers, which write into a `FlowSink`.
- `lower/stmt/sink.ts`: `StructuredSink` (plain `if`/`while`/`break`) and `FlatSink` (labelled
  instructions, see below); `lower/flow/dispatch.ts` `ControlFlowLowerer` turns flat
  instructions into a dispatch loop.
- `lower/places.ts` `PlaceResolver`: where a variable lives (JS local, module slot, instance
  field, ByRef `Ref`) and how to read, write and reference it.
- `lower/names.ts` `NameMangler`: every VBA name becomes `v_x`, `p_module_proc_kind`, `f_...`;
  internal names start with `$` or `x_`. No VBA name reaches the output otherwise.
- `lower/limits.ts` `LimitInstrumenter`: on entry `const $g = $c.g` (the run's guard) and
  `$g.enter()` (call depth); `$g.step()` at entry and every loop back-edge; depth restored at
  every exit.
- `rt/runtime.ts` `RuntimeServices` and `createFacade`: the frozen `$` object; `rt/classes.ts`
  `CompiledClass` and `ClassInstance` (a `VbaObject`), `rt/guard.ts` `RunSlot` (the current
  run's shared `LimitGuard`, the line index, `park`), `rt/registry.ts` `ProgramRegistry`.
- `load/program.ts` `CompiledProgram`: runs, events, `reset`, the run queue, and results through
  the shared outcome mapping (`vba-interpreter/exec`).

## Representations and calling convention

A value lives in one of three representations (`lower/repr.ts`): **raw** (a JS number, string or
boolean for Integer, Long, Double, String and Boolean variables), **value** (a runtime `Value`)
or **array** (a `VbaArray` for an array variable). Raw arithmetic uses the runtime's overflow
rules through `$.ckInt`, `$.ckLng`, `$.ckDbl`, `$.divN`; every other operation goes through the
runtime operator with the `strict` (no Variant operand) and comparison flags fixed at compile
time. Comparisons are typed only when an operand is a declared non-Variant variable, parameter or
function result, or a Boolean literal, as Office does.

Procedures are JS functions. A ByRef parameter receives a `Ref` unless `ProgramAnalysis` proves
the procedure never writes it and touches no shared state (then it travels by value). ByVal raw
types travel raw; everything else as a `Value`; a ParamArray as one Variant array. Instance
procedures take `$me` first. Class members called late (through `Object`, a Variant or an
interface) go through `ClassInstance.invoke`, which adapts the arguments to the same native
convention; calls through an interface use the qualified name `IShape.Area`, so late binding
through `Object` never reaches a private `IShape_Area` (438, as in Office).

Copies: the runtime's stores (`Ref.set`, `Cell`, array and UDT element stores, `Collection.Add`,
`assignArray`) copy arrays and UDTs themselves. Generated code copies (`$.copy`) only into a JS
slot it owns.

## Async

Host calls (`MsgBox`, a host object member, an implicit default member of a host object) may
return a Promise. A procedure is `async` only if it can reach one: it has late-bound or dynamic
member access, raises events, calls through an interface, calls an async library function,
evaluates an implicit default member or a default-member Let (the binder's
`facts.implicitCalls`), creates a class whose `Class_Initialize` is async, or calls such a
procedure (a fixpoint in `ProgramAnalysis`). An operand that may call a default member
(`mayCallDefault`) is read through `$.dv` (the runtime's `resolveDefaultMaybe`). Results are
settled with `($w = x, $.isP($w) ? await $c.park($w) : $w)`, so a host that answers synchronously
costs no microtask; `park` races the Promise against the run's deadline and cancel, so a host
that never answers cannot hold a run. A sync procedure that meets a Promise anyway raises error
51 through `$.sy` (a broken contract, never a hang).

Trade-off, measured (`bun bench/run.ts`): pure numeric code compiles to sync functions and runs
far faster than the interpreter; code that touches objects is async, and its awaits cost little
when the host answers synchronously. Members of class-typed variables bind early (native calls,
sync when the member is), except for classes used as interfaces. In the conformance corpus 1416
of 1613 generated functions are async: the harness's `Out` takes a Variant and prints it, which
may call a default member, so everything that prints is async.

## Control flow

A procedure without `GoTo`, `GoSub`, `On Error`, `Resume` or `On ... GoTo` uses `StructuredSink`:
plain JS `if`, labelled `while (true)` loops and `break`, `try/finally` only to close a
`For Each` cursor. Any of those statements switches the procedure to `FlatSink`: statements
become numbered instructions in a `switch` inside a dispatch loop, with a `catch` that applies
the runtime's `onError` (Resume Next continues at the next instruction, a handler label jumps).
`On Error`, `Resume` and `Err` use the runtime's own state helpers (`setOnError`, `resume`,
`onError`), so both executors trap identically (`Stop`, compile errors and aborts are never
trapped). `Erl` is captured when the handler catches the error. A For loop's increment and test
are one instruction, so an overflow at `Next` under Resume Next leaves the loop. Each statement
sets `$c.ln` to an index in the
line table (`lineInfo: false` drops it, about 8% smaller code and up to 30% faster loops), which
is how an untrapped error reports its module, procedure, line and column (the stack has that
innermost frame only).

## Object lifetimes

Class_Terminate runs when an object's last reference goes, at the end of the statement that
dropped it, on the runtime's reference counting (`retain`, `release`, `escape`,
`TerminationQueue`; `rt/lifetime.ts`). `ProgramAnalysis` turns it on only when some class
declares a Class_Terminate, and then only for the procedures that can hold, create or drop an
object (or call one that does); every other procedure compiles exactly as without it.

- Stores into a variable that can hold an object (Object, a class, a Variant) are counted:
  `x = $.sw(next, x)` retains the new value and releases the old one. Arrays that can hold objects
  count their elements; a UDT field, a host member argument, a value returned to the host and a
  default instance escape (they are never terminated).
- `LifetimeInstrumenter` (`lower/lifetime.ts`) holds a procedure's ByVal object parameters and
  `Me` on entry, releases its locals in reverse order of declaration, then its result, parameters,
  With subjects and `Me` on every exit, and on an error exit collects at its own depth before
  rethrowing, so its objects terminate before a caller's handler runs.
- Every statement of such a procedure ends with `if ($q.size > 0) $.gc($d, $m)`: it terminates
  what its frame queued since entry through the runtime's `collectTerminations`, the loop the
  interpreter uses: an error in Class_Terminate is dropped and Err restored.
  A Class_Terminate that may wait on a host makes the procedures that collect async.
- A With subject is held from `With` to `End With`; leaving the block by Exit or GoTo keeps it
  until the procedure leaves, and entering it again replaces it.
- Borrows (`Pins`): an array element passed ByRef locks its array (ReDim raises 10) and a
  temporary object passed ByRef is held, until the calling statement ends or a handler traps.
  These apply with or without lifetimes.

Cost (`bun bench/run.ts`, best of 5, Node 24): code that never touches objects is unchanged
(fib(24) 0.6 ms either way); Variant-heavy code pays about 10 to 15% (bubble sort of 1500
Variants 55 to 62 ms); creating and dropping 100k objects goes from 18 ms to 58 ms, most of it
running 100k Class_Terminate calls.

## The sandbox

- Generated code references only `$` (the frozen facade), its own mangled names (`v_`, `p_`,
  `c_`, `m_`, `a_`, `f_`, `x_`, `$`-prefixed internals) and literals. The emitter refuses
  anything else, and `SandboxValidator` parses the text with acorn and walks the tree: only the
  node kinds the emitter writes (no `this`, `new`, `class`, templates, regular expressions,
  object literals, block comments, generators, `var`, `typeof`, `delete`, `in`, `instanceof`,
  optional chaining or computed member access), every identifier resolved through its
  enclosing scopes to a declaration in the text or `$`, every property in the allow-list.
- VBA names are mangled and lower-cased (`[constructor]` becomes `v_constructor`), so
  `constructor`, `__proto__`, `eval`, `globalThis`, `Function`, `process` or `require` cannot be
  reached; undeclared names resolve through the bound model to Empty, a host global or 438,
  never to a JS global. Strings are emitted with JSON escaping plus U+2028/2029.
- Class members, events and host globals live in `Map`s keyed by lower-cased names, never in
  plain-object lookups.
- `new Function` still runs in the host realm. A host that runs untrusted documents should load
  the generated code in a Worker (or a separate realm) with only the runtime and its host-object
  proxies, which this design allows: the program needs nothing but `$`.
- Bounds: each run gets a fresh shared `LimitGuard` (`vba-interpreter/exec`), the same one the
  interpreter uses. Steps are counted at procedure entry and loop back-edges; the clock,
  `signal` and `isCancelled` are read at checks whose interval adapts to about every 4 ms (at
  most every 2048 steps), and after every big string or array operation the runtime reports to
  its work meter. Call depth and the signal are checked on entry (error 28, trappable as in VBA). `maxSteps`,
  `maxMillis` and cancellation end the run with status `limit` or `cancel`, never trappable. An
  async procedure that has computed for `yieldMillis` yields once to the event loop. Allocations
  and string lengths go through the runtime's limits.
- Runs are serialised: a call into the program made while a run computes (a host member calling
  back synchronously) joins it; one made while the run waits on its host queues behind it.

## Where to add things

- **A statement**: add a case to the dispatch table in `lower/stmt/statements.ts` and a method to
  the lowerer that owns that kind of statement (or a new one in `lower/stmt/`); write through the
  `FlowSink`, never emit control flow directly. Test it in `pipeline/statements.test.ts`.
- **An expression**: the dispatch table in `lower/expr/expressions.ts`.
- **A runtime operation generated code needs**: a glue method in the owning `rt/` class, its name
  in `RT_MEMBERS` (`abi/runtime-abi.ts`) and in `createFacade`. Any new property name generated
  code reads goes in `VALUE_PROPERTIES`.
- **A library function**: nothing here; `vba-interpreter/semantic`'s `LIBRARY_FUNCTIONS` and the
  runtime library define it, and `rt/library.ts` adapts every entry by its calling convention.

## Known gaps

`src/compile/pipeline/conformance-known.json` lists the corpus cases that fail (none: 183 of 183 pass);
the list may only shrink. File I/O statements raise 445.

Order of evaluation follows Office: a store into a declared array or an early-bound Property Let
evaluates the right side before the indexes; a Variant holding an array and a late-bound Let
evaluate the indexes first. A UDT variable is storage: `a = b` copies b's fields into a's record,
so a With block or a reference over `a` sees them.
