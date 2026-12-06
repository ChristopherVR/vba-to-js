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
   would recognise (445, 51), never to a silent no-op. A `LowerError` in one procedure becomes a
   diagnostic.
3. **Emit** (`emit/`): `JsEmitter` prints the IR. It refuses any identifier, property or runtime
   member outside its allow-lists (`EmitError`, reported as a diagnostic, never run).
4. **Load** (`load/`): `SandboxValidator` tokenises the text and checks it again; `SandboxLoader`
   evaluates it with `new Function('$', ...)`, the only evaluation in the package. The body
   registers its procedures, classes and module initialiser on the facade; `CompiledProgram`
   implements the contract over that registry.

## Layers

One-way, enforced by `src/layers.test.ts` (which also rejects run-time import cycles):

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
- `lower/limits.ts` `LimitInstrumenter`: step checks at procedure entry and loop back-edges, the
  call-depth check at entry.
- `rt/runtime.ts` `RuntimeServices` and `createFacade`: the frozen `$` object; `rt/classes.ts`
  `CompiledClass` and `ClassInstance` (a `VbaObject`), `rt/guard.ts` `ExecGuard` (steps, clock,
  depth, abort signal), `rt/registry.ts` `ProgramRegistry`.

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

Host calls (`MsgBox`, a host object member) may return a Promise. A procedure is `async` only if
it can reach one: it has late-bound or dynamic member access, raises events, calls through an
interface, calls an async library function, creates a class whose `Class_Initialize` is async, or
calls such a procedure (a fixpoint in `ProgramAnalysis`). Results are settled with
`($w = x, $.isP($w) ? await $w : $w)`, so a host that answers synchronously costs no microtask.
A sync procedure that meets a Promise anyway raises error 51 through `$.sy` (a broken contract,
never a hang).

Trade-off, measured (`bun bench/run.ts`): pure numeric code compiles to sync functions and runs
1.5 to 300 times faster than the interpreter; code that touches objects is async, and its awaits
cost little when the host answers synchronously. Members of class-typed variables bind early
(native calls, sync when the member is), except for classes used as interfaces. In the
conformance corpus 1102 of 1513 generated functions are still async: the harness's `Out` writes
to a host object, so everything that prints is async. Macros that print through a synchronous
host pay one `isP` check per call, not a microtask.

## Control flow

A procedure without `GoTo`, `GoSub`, `On Error`, `Resume` or `On ... GoTo` uses `StructuredSink`:
plain JS `if`, labelled `while (true)` loops and `break`, `try/finally` only to close a
`For Each` cursor. Any of those statements switches the procedure to `FlatSink`: statements
become numbered instructions in a `switch` inside a dispatch loop, with a `catch` that applies
the runtime's `onError` (Resume Next continues at the next instruction, a handler label jumps).
`On Error`, `Resume` and `Err` use the runtime's own state helpers (`setOnError`, `resume`,
`onError`), so both executors trap identically. Each statement sets `$c.ln` to an index in the
line table (`lineInfo: false` drops it, about 8% smaller code and up to 30% faster loops), which
is how an untrapped error reports its module and line.

## The sandbox

- Generated code references only `$` (the frozen facade), its own mangled names (`v_`, `p_`,
  `c_`, `m_`, `a_`, `f_`, `x_`, `$`-prefixed internals) and literals. The emitter refuses
  anything else, and `SandboxValidator` re-checks the text token by token: no `this`, no
  template literals, no regular expressions, no `new`, `import`, `eval`, `arguments`,
  `typeof`, `with`, `class` or `in`, no computed member access, no property outside the
  allow-list.
- VBA names are mangled and lower-cased (`[constructor]` becomes `v_constructor`), so
  `constructor`, `__proto__`, `eval`, `globalThis`, `Function`, `process` or `require` cannot be
  reached; undeclared names resolve through the bound model to Empty, a host global or 438,
  never to a JS global. Strings are emitted with JSON escaping plus U+2028/2029.
- Class members, events and host globals live in `Map`s keyed by lower-cased names, never in
  plain-object lookups.
- `new Function` still runs in the host realm. A host that runs untrusted documents should load
  the generated code in a Worker (or a separate realm) with only the runtime and its host-object
  proxies, which this design allows: the program needs nothing but `$`.
- Bounds: `ExecGuard` counts steps at procedure entry and loop back-edges (a counter compare on
  the hot path, the clock and the `AbortSignal` read every 2048 steps), checks call depth on
  entry (error 28, trappable as in VBA) and enforces `maxSteps`, `maxMillis` and cancellation as
  untrappable aborts. Allocations and string lengths go through the runtime's limits.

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

`src/pipeline/conformance-known.json` lists the corpus cases that fail (177 of 182 pass); the
list may only shrink. Four need `Class_Terminate` at the moment the last reference goes (an object
held in an array or collection, a With subject or a local at a scope exit), which needs
reference counting neither executor has. `rv_byref_element_redim` needs an array element passed
ByRef to lock its array for the duration of the call (ReDim in the callee raises 10). File I/O
statements raise 445.

Order of evaluation follows Office: a store into a declared array or an early-bound Property Let
evaluates the right side before the indexes; a Variant holding an array and a late-bound Let
evaluate the indexes first. A UDT variable is storage: `a = b` copies b's fields into a's record,
so a With block or a reference over `a` sees them.
