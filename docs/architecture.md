# Architecture

`vba-to-js` has one front end and two back ends. The front end is vba-interpreter's parser
(`vba-interpreter/lang`) and binder (`vba-interpreter/semantic`): every name, call, type and
`With` block is resolved there, once, and this package never resolves a name itself. The back
ends do two different jobs:

- the **compiler** turns the bound program into fast JavaScript that runs it on the VBA runtime,
  sandboxed: `compileProgram(options)` returns the executor contract's `VbaProgram` (the same
  `procedures()`, `run()`, `fireEvent()`, `diagnostics` and `dispose()` as the interpreter's
  `createInterpreter`), and `compileToModule(options)` writes the same program as one standalone
  ES module. Its output is not meant to be read.
- the **translator** turns the bound program into readable TypeScript (`translateModules`) and
  reads that TypeScript, or hand-written TypeScript, back as VBA (`reverseModules`).

## The two pipelines

```
                       +--------------------- vba-interpreter (build-time) ---------------------+
 VBA modules --------> | lang: parse  -->  semantic: bind (names, calls, types, With, errors)   |
                       +-------------------------------------+----------------------------------+
                                                             | BoundProgram
                  +------------------------------------------+------------------------------+
                  |  compile (fast, sandboxed)                |  translate (readable)        |
                  v                                           v                              |
   lower --> IR --> emit --> JS body                 front: comments, blank lines          |
                               |                              |                              |
        +----------------------+------------+        ModuleTranslator --> TS AST --> printer |
        v                                   v                 |                              |
  load: SandboxValidator,          compileToModule:           v                              |
  new Function('$', body)          body + prepared data   Module1.ts ... + vba-helpers.js ----+
  + run: instantiate               + run (bundled)              |        (tree-shaken helpers)
        |                                   |                   | reverse: @babel/parser
        v                                   v                   v
  VbaProgram (in process)          program.js (standalone)   Module1.bas / Class1.cls
```

Standalone output imports nothing. `scripts/build-standalone.mjs` bundles, at build time, the
helpers with the VBA runtime they wrap (`HELPERS_JS`, `HELPERS_DTS`) and the compiler's run-time
half with the runtime (`RUNNER_JS`) into git-ignored `src/standalone/*.generated.ts` string
modules. The translator tree-shakes `HELPERS_JS` to the helpers a project uses
(`standalone/shake.ts`, top-level declarations reached from the requested exports) and writes it
as `vba-helpers.js` beside the modules; `compileToModule` appends `RUNNER_JS` to the generated
body. So vba-interpreter is needed to build vba-to-js and to translate or compile, never to run
the output.

## Compiler pipeline: from source to running code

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
4. **Prepare** (`pipeline/compile.ts` `prepare`): what the program needs at run time as plain data
   (`run/prepared.ts`: diagnostics, the line table, procedures, which procedure each compile error
   blocks).
5. **Load and instantiate** (`load/`, `run/`): `SandboxValidator` parses the text (acorn) and
   checks it again; `SandboxLoader` evaluates it with `new Function('$', ...)`, the only
   evaluation in the package. `instantiate` builds the runtime services and the frozen facade,
   loads the body (which registers its procedures, classes and module initialiser) and returns
   `CompiledProgram`, the contract over that registry. A standalone module calls the same
   `instantiate` on its inlined body, audited when the module was written.

## Layers

One-way, enforced by `src/layers.test.ts` (which also rejects run-time import cycles and checks
that `@babel/types` is imported for types only). The compiler lives in `src/compile/`:

| Layer      | Imports                                | Holds                                                                                                                                                    |
| ---------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `abi`      | -                                      | What generated code and the runtime agree on: the facade member list (`RT_MEMBERS`), allowed properties, signature strings, library keys, the line table |
| `ir`       | -                                      | The IR node types and builders                                                                                                                           |
| `rt`       | `abi`                                  | The runtime facade `$` (`facade.ts`) and the services behind it: thin glue over `vba-interpreter/runtime`                                                |
| `lower`    | `abi`, `ir`                            | Bound model to IR                                                                                                                                        |
| `emit`     | `abi`, `ir`                            | IR to text, with the allow-lists                                                                                                                         |
| `load`     | `abi`, `ir`, `emit`, `rt`              | Validation, evaluation, `CompiledProgram`                                                                                                                |
| `run`      | `abi`, `load`, `rt`, `host`, `browser` | `instantiate`: a runnable program from prepared data and a body; the entry `RUNNER_JS` is bundled from (with the host API and the browser platforms)     |
| `pipeline` | all of the above, `standalone`         | `compileProgram`, `compileToModule`, `compileToSource`                                                                                                   |

The translator and what the package shares, in `src/`:

| Layer        | Imports                               | Holds                                                                                                         |
| ------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `bridge`     | `vba-interpreter/lang`                | VBA type spellings, helper and library names, and identifier validation using the VBA lexer                   |
| `helpers`    | `bridge`, `browser`                   | `vba-to-js/helpers`: thin wrappers over `vba-interpreter/runtime` that translated code calls                  |
| `host`       | -                                     | `vba-to-js/host`: the host API re-exported from the runtime (`hostClass`, values, program and platform types) |
| `browser`    | -                                     | `vba-to-js/browser`: `browserPlatform`, `MemoryFileSystem`, `OpfsFileSystem` (any engine)                     |
| `node`       | -                                     | `vba-to-js/node`: `nodePlatform`, `NodeFileSystem`; imports `node:fs`, so no other layer imports it           |
| `front`      | `bridge`                              | The project: bound modules plus comments and blank lines, and the diagnostics type                            |
| `ts`         | `bridge`                              | A small TypeScript AST and its printer, with source maps and the output gate                                  |
| `standalone` | -                                     | The generated bundles and the tree-shakers over them (JavaScript and declarations)                            |
| `translate`  | `bridge`, `front`, `ts`, `standalone` | VBA to TypeScript: `ModuleTranslator`, the statement and expression translators, the control-flow shapes      |
| `reverse`    | `bridge`, `front`                     | TypeScript to VBA: Babel AST to VBA text, with the type inference the choices need                            |
| `cli`        | `compile`, `translate`, `reverse`     | The `vba-to-js` command                                                                                       |

`rt` and `helpers` are the only places that call `vba-interpreter/runtime` value operations. When
the runtime's API changes, the glue changes and neither generated nor translated code does.
`browser` and `node` only re-export the interpreter's platforms, so users never import
vba-interpreter; nothing but the `node` entry reaches `node:fs`, so the other entries and every
standalone bundle stay usable in a browser.

## The translator

`translate/program.ts` binds the project once (`front/project.ts` `VbaProject`), then writes each
module with `ModuleTranslator` into the TypeScript AST of `ts/ast.ts`, which `TsPrinter` prints
with a source map back to the VBA. `ProgramFacts` (`translate/analysis.ts`) answers the
whole-program questions: which ByRef parameters a procedure writes (those become `Ref<T>`),
which procedures need a state machine, which classes are interfaces, which storage has its
address taken (`AddressFacts`), which String places keep the null string (`NullText`), how many
dimensions arrays have (`ArrayRanks`), and which parameters of events are references
(`event-facts.ts`). Assignments are in `assign.ts` (a variable, a member), `indexed-stores.ts` (with
indices), `value-first.ts` (the right side before the indices, where it shows) and `storage.ts` (`ReDim`, `Mid`, `LSet`); arguments in `arguments.ts`, with the storage a
ByRef one names in `references.ts`; comparisons in `comparisons.ts`; loops in `loops.ts`; what a class
tells the helpers about its members in `class-metadata.ts`. The helpers have late-bound reads in
`statements.ts`, stores in `stores.ts` and their awaited forms in `async-members.ts` and
`async-stores.ts`, and count objects in `lifetime.ts` over `object-frame.ts`, those in records in
`record-fields.ts`; `translate/held.ts` says which operands a statement has to hold, and
`helpers/byref.ts` has what a call lends its ByRef parameters. A form
module is a class on `VbForm` (`helpers/forms.ts`), whose undeclared members come from the object
`createUserForm` gives; `helpers/user-forms.ts` is `UserForms`. `object-checks.ts` and
`typed-ref.ts` hold ByRef arguments to the declared types, and `translate/nullable.ts` says which
typed expressions may be Null. `ImportSet` collects the
helpers, other modules and the host object a module uses. Every construct either translates or
adds a diagnostic with its VBA span (`front/diagnostics.ts`); see
[translation.md](translation.md) for the shapes and the gaps.

Nothing reaches the output unchecked. The translator writes every VBA name with `tsName`
(`bridge/identifiers.ts`, one to one: no two VBA names share an identifier), and `TsPrinter`
writes every name, type, literal and comment through `ts/gate.ts`: names through `tsBinding`
(which makes any text an identifier), types through a small type grammar (`ts/type-text.ts`),
comments one `//` per line, and no member of JavaScript's own machinery written bare (those go
through `ObjectMembers` in `translate/object-members.ts`, the one path for a member name from
VBA, to the `vbMember`, `vbCall` and `vbSetMember` helpers); `CodeWriter` refuses a
line holding a line break. Names the translator makes up come from `ProcedureContext.fresh` and
`translate/generated.ts`, which avoid every VBA name of the procedure or module. The reverse writes
every VBA name through `vbaName` (`bridge/vba-names.ts`). The gates are the one place to look
when asking whether text from an input can become code in an output
([translation.md](translation.md#safety)).

With `async: true` the modules are written the same way, and `translate/async/` then rewrites the
syntax trees. While they are written, the translators note in `WaitTags` (`tags.ts`) which
expressions reach the host, call a procedure, create an object or can hold one (`ObjectFlow`,
`flow.ts`). `AwaitPass` (`pass.ts`, `helper-calls.ts`) places each `await` and swaps helpers for
their awaited forms by the lists in `bridge/async.ts`; `WaitPlan` (`plan.ts`) spreads waiting to
the callers until nothing changes. If a property procedure waits, the project is written once more
with methods in place of its accessors. Helpers that both kinds of code need (leaving a procedure,
`Load` and `Unload` of a form) are generators in `helpers/`: `helpers/steps.ts` runs one at once,
or awaits what it yields. On the way back `reverse/async.ts` turns the awaited forms
of a translated file into the synchronous ones before anything reads it.

`reverse/program.ts` parses every file with `@babel/parser` (TypeScript plugin, error recovery),
builds `ProgramInfo` (modules, classes, records, enums and their member types), then writes each
module with `ModuleWriter`: `StatementWriter` dispatches to the loop, select, error-handler and
state-machine writers, `ExpressionWriter` and `CallWriter` turn expressions and helper calls back
into VBA, with `TypeInference` deciding `&` against `+`, `Is` against `=` and `Set` against a
plain store. `// @vba` comments (`CommentCursor`) come back as the VBA lines they hold.

A hand-written file is first rewritten in its syntax tree by `reverse/desugar/`, before `ProgramInfo`
reads it: a pass each for inheritance (`inherit.ts` copies the members of the base), static members
(`statics.ts` moves them to the module), `#private` names, generators and iterators (`generators.ts` for those that can be a list, `steps/` for a class that stops at each `yield`: `decide.ts` chooses, `machine.ts` takes the body apart into states, `stepper.ts` writes the class, `consumers.ts` the loops and calls that use it), local classes and
objects with methods, tagged templates, promises, timers, symbols, proxies, decorators, and classes that extend
`Error`, `Map`, `Set` or `Array`. What a pass leaves alone is refused by the writers.
`module-uses.ts` finds the variables of a file that its classes or other files use, so that they are
Public and set before their first use. Last, `legal-names.ts` renames in the written text what Office
refuses to have declared: keywords, which the writers put in brackets, and COM's own members.

`reverse/order/` keeps TypeScript's order of evaluation: `effects.ts` and `functions.ts` work out what each
operand reads and changes, and `OperandOrder` keeps an operand in a temporary when a later one would change it.
An expression is written once, taken back with `checkpoint.ts`, and written again only when two operands meet.

`reverse/aliases/` finds the arrays a program holds under several names, which VBA would copy, and says what to
store back after a change, or reports an error. `static-types.ts`, `object-types.ts` and `shapes.ts` give nested
objects their types.

What VBA has no form for goes through `Substitutes` (`reverse/substitutes/`), one small class per
construct family, each reporting a `substitute` warning: `IterationWriter` (`for ... in`, `for ...
of`), `LambdaWriter` and `Environments` (function values and closures, with `capture.ts`
resolving which variables a closure shares and `lambda-site.ts` writing the `<Module>Fn` dispatcher
and `<Module>Env` classes), `CallbackWriter` (array methods as loops), `ConditionalWriter`,
`DestructureWriter`, `SpreadWriter`, `ErrorSubstitutes` (`try`, `throw`), `CollectionWriter`
(Dictionaries), `LibraryWriter` (strings, arrays, numbers, `console`), `HeldArrays` and `JsonPlaces` (stores into an array or
value that another object holds, which VBA would make in a copy), `locked-loops.ts` (loops that `For Each` would
leave with their array locked), `TypeTests`, and
`refusals.ts`, which gives each construct with no VBA form its reason. The procedures they need are
collected by `SupportLibrary` (`reverse/support*.ts`) and written as one `TsSupport` module. The matcher for patterns beyond `VBScript.RegExp` (`support-pattern.ts`) and the
queue of promises and timers (`support-promises.ts`) are part of it.

## Main classes of the compiler (under src/compile)

- `lower/compiler.ts` `Compiler`: orders constants and UDTs, compiles each module
  (`ModuleCompiler`) and procedure (`ProcedureCompiler`).
- `lower/analysis.ts` `ProgramAnalysis`: which procedures must be `async`, which ByRef parameters
  can travel by value, which classes are interfaces.
- `lower/signature.ts` `Signatures`: the native calling convention of each procedure.
- `lower/lowering.ts` `Lowering`: the per-procedure service every lowerer uses (`expr`, `value`,
  `raw`, `settle`, `memberName`).
- `lower/expr/*`: `ExpressionLowerer` dispatches by node kind to `NameLowerer` (bindings),
  `OperatorLowerer`, `CallLowerer` (+ `ArgumentLowerer`) and the object helpers.
- `lower/stmt/*`: `StatementLowerer` dispatches to `AssignmentLowerer` (with
  `PropertyStoreLowerer` for Property Let and Set, `ValueStoreLowerer` for what the run decides), the control, loop, jump and misc lowerers,
  which write into a `FlowSink`.
- `lower/stmt/sink.ts`: `StructuredSink` (plain `if`/`while`/`break`) and `FlatSink` (labelled
  instructions, see below); `lower/flow/dispatch.ts` `ControlFlowLowerer` turns flat
  instructions into a dispatch loop.
- `lower/places.ts` `PlaceResolver`: where a variable lives (JS local, module slot, instance
  field, ByRef `Ref`) and how to read, write and reference it.
- `lower/names.ts` `NameMangler`: every VBA name becomes `v_x`, `p_module_proc_kind`, `f_...`;
  internal names start with `$` or `x_`. No VBA name reaches the output otherwise.
- `lower/limits.ts` `LimitInstrumenter`: on entry `const $g = $c.g` (the run's guard) and
  `$g.enter()` (call depth and the caller's line); `$g.step()` at entry and every loop back-edge;
  `$g.exit($d)` restores the depth and the caller's line at every exit.
- `rt/runtime.ts` `RuntimeServices` and `rt/facade.ts` `createFacade`: the frozen `$` object;
  `rt/classes.ts` `CompiledClass` and `ClassInstance` (a `VbaObject`), `rt/guard.ts` `RunSlot`
  (the current run's shared `LimitGuard`, the line index, `park`; it is also the session's work
  meter), `rt/registry.ts` `ProgramRegistry`, `rt/files.ts` `FileStatements` (the file
  statements over the session's platform), `rt/platform.ts` `adoptPlatform`, `rt/entry.ts`
  `CallEntry` (how a host's call into a program object reaches the scheduler).
- `load/program.ts` `CompiledProgram`: runs, events, `reset` and `dispose`, over
  `load/scheduler.ts` `RunScheduler` (the run queue, host callbacks, how a run ends), with
  results through the shared outcome mapping (`vba-interpreter/exec`).

## Representations and calling convention

A value lives in one of three representations (`lower/repr.ts`): **raw** (a JS number or boolean
for Integer, Long, Double and Boolean variables, or a complete string literal), **value** (a
runtime `Value`) or **array** (a `VbaArray` for an array variable). String variables, parameters
and return values keep the runtime representation so a trailing byte produced by `ChrB` or
`MidB` survives a store or procedure call. Raw arithmetic uses the runtime's overflow
rules through `$.ckInt`, `$.ckLng`, `$.ckDbl`, `$.divN`; every other operation goes through the
runtime operator with the `strict` (no Variant operand) and comparison flags fixed at compile
time. Comparisons are typed only when an operand is a declared non-Variant variable, parameter or
function result, or a Boolean literal, as Office does.

Procedures are JS functions. A ByRef parameter receives a `Ref` unless `ProgramAnalysis` proves
the procedure never writes it and touches no shared state (then it travels by value). Either way a
temporary passed for it is converted to the parameter's type in the caller, with the errors of a
Let (`Q "abc"` for `x As Long` is error 13), and an object must be of the parameter's class. ByVal raw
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
procedure (a fixpoint in `ProgramAnalysis`). With `yields` (the default when `signal` is given), so
is one that loops, jumps or recurses, which lets timers run while it computes. An operand that may call a default member
(`mayCallDefault`) is read through `$.dv` (the runtime's `resolveDefaultMaybe`). Results are
settled with `($w = x, $.isP($w) ? await $c.park($w) : $w)`, so a host that answers synchronously
costs no microtask; `park` races the Promise against the run's deadline and cancel, so a host
that never answers cannot hold a run. A sync procedure that meets a Promise anyway raises error
51 through `$.sy` (a broken contract, never a hang). An object passed to a library function has its
default member read first (`rt/library-arguments.ts`), since the runtime's functions read it
synchronously.

Trade-off, measured (`bun bench/run.ts`): pure numeric code compiles to sync functions and runs
far faster than the interpreter; code that touches objects is async, and its awaits cost little
when the host answers synchronously. Members of class-typed variables bind early (native calls,
sync when the member is), except for classes used as interfaces. In the conformance corpus 1416
of 1613 generated functions are async: the harness's `Out` takes a Variant and prints it, which
may call a default member, so everything that prints is async.

## Debug builds

With `compileProgram({ debugger })` lowering makes a debug build (`LowerOptions.debug`); without it
nothing below is emitted. Every procedure is async and every parameter keeps its declared ByRef form.
`lower/debug.ts` adds the frame of each procedure, `const $df = $.dbg(n, () => refs, () => values)`,
and the pause points, `if ($df.at(n)) await $df.pause()`, before each statement and each test of an
`ElseIf`, `Case` or loop. Points, frames and class fields are described by a table kept as plain data
(`abi/debug-table.ts`), apart from the line table, so error locations are those of an ordinary build.

`rt/debugger/` runs it: `DebugSession` (one per program) samples the settings when the scheduler
starts a run, `RunDebugger` decides where to pause and applies commands, `ValueReader` copies values
without running code (a reference a host passed in is never read), `PauseInspector` and `WatchRunner`
serve `evaluate` and `assign`. The runtime knows only the interface `rt/debug-hooks.ts`, so standalone
modules do not carry any of it. A watch is compiled like the program (`pipeline/debug.ts`):
`bindWatch` binds it in the paused procedure's scope, `lower/watch.ts` lowers it to one function whose
parameters are the references and values it names, and `SandboxLoader` audits and evaluates it. When
a run ends while a watch waits on the host, `RunSlot.breaker` ends that wait too, so nothing of the
watch is left to run beside the next run.

## Files and the platform

What a program's file statements, file functions (`Dir`, `Kill`, `FileLen`, ...), `Environ`, the
clock and `CreateObject` reach is the session's platform (`session.platform`, from
`vba-to-js/browser` or `vba-to-js/node`, or the host's own); without one, file work raises 445,
as in the interpreter. `lower/stmt/files.ts` `FileLowerer` lowers `Open`, `Close`, `Print #`,
`Write #`, `Input #`, `Line Input #`, `Get`, `Put`, `Seek`, `Lock`, `Unlock`, `Width #` and `Name`
to the `$.f*` glue (`rt/files.ts`), which calls the runtime's shared file functions; what a value
cannot tell (a Variant target, a `String * n` length, how `Input #` types a field) comes from the
declared type through `inputKindOf` and `recordShapeOf` of `vba-interpreter/exec`, as in the
interpreter. The other file statements (`Kill`, `MkDir`, `FileCopy`, `Reset`, ...) are library
functions with the `session` convention. `Open`, `Close` and `Name` may wait on the platform, so
their procedures are async; `Input #`, `Line Input #` and `Get` write their targets, so a ByRef
parameter they fill keeps its `Ref`.

## Forms and document events

A form module (`kind: 'form'`) is a class whose lifecycle events are `UserForm_*`.
`rt/form-instances.ts` keeps each instance's state (loading, loaded, closing, unloaded) and the
object `createUserForm` gave it (`ClassInstance.base`), to which unknown members fall.
`rt/loaded-forms.ts` is the global `UserForms`: the loaded instances, `Count`, `Item` and `Add`.
`rt/user-forms.ts` does the same for document modules named in `lazyUserForms`: generated code
asks `$.uf(doc)` before each use, only in programs that have such a form. `rt/event-calls.ts` runs
handlers by name, after asking the compile gate, and marks errors that leave them as untrappable.

An event of a form whose modal `Show` the run waits on runs inside that wait: `RunSlot.during`,
which the innermost `park` waits for before the run goes on (`RunScheduler.enterModal`). `park` is
only for waits on the host; an async callee is awaited directly. A Promise the runtime waits on
itself (a default member, a value it goes on to store) passes `RunSlot.awaits`: after the answer the
run computes again, and what follows does not run when the run has ended meanwhile. A run that a
host member starts inside the run in progress goes through `RunSlot.nest`, which makes the rest of
that member's work a wait of the outer run. With `takeHostEvents`, every
statement that waited is followed by `$.hostEvents()` (`rt/host-events.ts`).

`RunScheduler` ends every run and every host callback as the interpreter does: objects due for
Class_Terminate are collected, the files still open are written back (`files.flush()`), and file
work the run left waiting stops (`files.endWork()`). A run ended by `End` closes every file
(`reset`) and the result waits for that closing; a failed run's closing writes are settled, never
reported. `dispose` stops file work and writes back what is open. The run slot is the session's
work meter, so a long RegExp search or file operation sees the time limit and cancel.
`adoptPlatform` wraps the platform's file system and `GetObject`, so a refusal raised by another
copy of the runtime (a `vba-to-js/node` platform given to a standalone module, which carries its
own) keeps its VBA number instead of becoming 51.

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
is how an untrapped error reports its module, procedure, line and column. `$g.enter()` records the
caller's line and `$g.exit($d)` puts it back, so the error's stack lists the calling frames as the
interpreter's does.

## Object lifetimes

Class_Terminate runs when an object's last reference goes, at the end of the statement that
dropped it, on the runtime's reference counting (`retain`, `release`, `escape`,
`TerminationQueue`; `rt/lifetime.ts`). `ProgramAnalysis` turns it on only when some class
declares a Class_Terminate or a `WithEvents` variable (which stops handling events with its
object), or `UserForms` or a host's form objects need to know when a form goes, and then only for the procedures that can hold, create or drop an
object (or call one that does); every other procedure compiles exactly as without it. A debug build includes them
all, since a watch can drop an object anywhere.

- Stores into a variable that can hold an object (Object, a class, a Variant, a record with such a
  field) are counted: `x = $.sw(next, x)` retains the new value and releases the old one. Arrays
  and records count what they hold while something holds them (the runtime's `Holder`), so the
  objects of an array or a record go with its last variable, and a copy keeps them. A host member
  argument, a value returned to the host and a default instance escape (they are never terminated).
- `LifetimeInstrumenter` (`lower/lifetime.ts`) holds a procedure's ByVal object parameters and
  `Me` on entry, releases its locals in the order Excel does, a hash of their names (`order/release.ts`), then its result, parameters,
  With subjects and `Me` on every exit, and on an error exit collects at its own depth before
  rethrowing, so its objects terminate before a caller's handler runs.
- `rt/store-order.ts` gives the order in which a property store lets go of its temporary objects,
  `order/left-loops.ts` finds the loops a jump can leave with their array locked, `order/deferred.ts` the
  variables Excel reads after a call, and `order/refused-values.ts` what `Len` does not take.
- Every statement of such a procedure, a GoTo included, ends with `if ($q.size > 0) $.gc($d, $m)`: it terminates
  what its frame queued since entry through the runtime's `collectTerminations`, the loop the
  interpreter uses: an error in Class_Terminate is dropped, and Err and the call depth are restored.
  A Class_Terminate that may wait on a host makes the procedures that collect async.
- The tests of If, Case, Do and While, and the headers of Select Case, With and For, end like a
  statement (`$.hdr`): what they borrowed is given back and what they dropped terminates before
  the body runs. A For Each header does not: the loop holds its collection and the items it walks
  until it ends or is left.
- A With over an element of an array or a field of a record keeps a reference to the place when the
  block, or code it reaches, can replace what is there (Erase, ReDim, a record assignment); a block
  whose subject failed under Resume Next has none, and its members are error 91.
- A With subject is held from `With` to `End With`; leaving the block by Exit or GoTo keeps it
  until the procedure leaves, and entering it again replaces it.
- Borrows (`Pins`): an array element passed ByRef locks its array (ReDim raises 10) while the
  procedure runs, not while later arguments are evaluated (`$.ul`, `$.lk`) or once the call is
  over (`$.fr`, only in a statement with another call), and a temporary passed ByRef for a
  parameter that can hold an object sits in a counted cell (`HeldCell`), until the calling
  statement or test ends or a handler traps. An object passed that way stays alive as long as its
  cell, even if the callee replaces it.
  These apply with or without lifetimes.
- Operands (`HeldLowerer`, `lower/held.ts`): an argument, a call's object or the array of an index
  that is already evaluated is held while a later part of the statement can run code, which could
  drop its last reference. Nothing is emitted when no later part can. An argument whose default
  member was read stays held until the procedure has its parameters, at the end of its first
  statement (`$.ho`, `$.bd`).
- A trapped error collects before the handler or the next statement runs.

A Variant, or an element of an array in one, given to a ByRef parameter of another type is
converted for the call and takes the parameter's value when the call returns (`ConvertedRef`, `writeBack` in
`rt/held-cell.ts`): `$.back(call, refs)` in an early call, `Adapter.lateBound` in a late one. This
is so with or without lifetimes.

A place declared As New is a `LazyPlace` (`rt/lazy.ts`): its object is made when the place is read,
which may wait for a Class_Initialize that asks a host, so `$.rd` and `Adapter.lateBound` await
`ensure` where a plain reference has `get`. A host's member receives values, so
`rt/host-arguments.ts` makes those objects first.

Cost (`bun bench/run.ts`, best of 5, Node 24): code that never touches objects is unchanged
(fib(24) 1.3 ms either way); Variant-heavy code pays about 10 to 25% (bubble sort of 1500
Variants 124 to 147 ms); creating and dropping 100k objects goes from 47 ms to 117 ms, most of it
running 100k Class_Terminate calls. Keeping the caller's line for an error's stack costs about
2.5 ns a call, which shows in code that is all calls (fib(24) was 0.9 ms without it).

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
- Runs are serialised: a `run` made while a run computes (a host member calling back
  synchronously) joins it; one made while the run waits on its host queues behind it. A host's
  call into a program object (a class member, a WithEvents handler) joins any run in progress,
  since a compiled run also awaits its own async procedures and the runtime calls back from those
  continuations; outside a run it runs as a callback of its own, ended like a run, and a failure
  reaches the host as a `VbaCallbackFailure`.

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

`src/compile/pipeline/conformance-known.json` lists the corpus cases that fail. All 281 cases
in the sibling vba-interpreter corpus pass. The list may only shrink.

For positional calls to a late-bound compiled class, `items`, `items()` and
`State.items()` can pass the same declared array storage to a ByRef parameter.
An explicitly parenthesized argument such as `(items)` passes a copy. Late-bound
named arguments and host callbacks still receive values.

Order of evaluation follows Office: a store into a declared array or an early-bound Property Let
evaluates the right side before the indexes; a Variant holding an array and a late-bound Let
evaluate the indexes first. All arguments of a call are evaluated before the first is converted to
its parameter's type, from left to right (`NativeArgumentLowerer`); generated code stores them only
when a conversion can show, which `src/order/runs-code.ts` answers. The calls among
the arguments of early-bound calls run before the statement that holds them starts, as Excel does it
(conformance cases `arguments_ahead*`): `src/order/ahead.ts` finds them for both back ends,
`lower/order.ts` moves them for compiled code and `translate/order.ts` writes them as `vbFirst`. A store through Nothing raises
91 once its indexes and value have run. A ReDim converts its bounds before it looks up the array. `Mid`
and `MidB` find the array element they change, which raises error 9 when there is none, before their
operands run, and read it after them (`MiscLowerer.slotFirst`), and the same goes for a record's
field in an element. Any other target of theirs, and that of `LSet` and `RSet`, is looked up after
the operands. A UDT variable is storage: `a = b` copies b's fields into a's record, so a With block
or a reference over `a` sees them.

A Let follows the place it stores to, on the runtime's shared rules (vba-interpreter's
`letValue`, `letDefault`, `letMember`): a Variant keeps an object's default member read once
(`$.lv`), a typed place converts to its simple value, and a place declared as an object assigns
its object's default member with the right side as it is (`$.ldef`; an As New variable or element
is created first). A compiled class's Property Let receives the right side as it is, its field
what a variable would store, and a host object's Let what a variable would store (`letPort` in
`rt/let.ts`).
