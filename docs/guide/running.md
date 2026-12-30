---
title: Running compiled programs
description: Give a compiled program your objects, run macros, read results and errors.
---

# Running compiled programs

A compiled program is a `VbaProgram`: list its procedures, `run` one, `fireEvent` an event
procedure, read its `diagnostics`, `dispose` it. This page shows the parts you use most: your
objects, results and errors.

## Options

`compileProgram(options)` accepts:

| Option                                       | What it does                                                                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `modules`                                    | The module texts: `standard`, `class`, `document` and `form` modules, by name.                                                                         |
| `globals`, `globalObject`, `documentObjects` | Your objects: names the code can use directly, an object whose members are global (as Excel's `Application`), and the objects behind document modules. |
| `session`                                    | `Debug.Print`, `MsgBox` and `InputBox`, the locale, and the `platform`: files, the clock and `Environ` ([Files and the platform](./files)).            |
| `limits`, `signal`, `isCancelled`            | The bounds of each run, and two ways to cancel one ([Sandbox and limits](./sandbox)).                                                                  |
| `lineInfo`                                   | Track the line of each statement so errors report where they happened (default `true`, see [The generated code](./generated-code#line-tracking)).      |

## Your objects

Host objects implement the `VbaObject` protocol, usually through `hostClass`: a name, members
with getters, setters and methods, an optional default member and an enumerator for
`For Each`. They come from `vba-to-js/host`, with the value functions (`vStr`, `toStr`, `EMPTY`)
and the types of a program and its results. This example uses a small spreadsheet:

<<< @/examples/host-objects.ts

<<< @/examples/host-objects.output.txt [output]

A host member may return a Promise (to ask a server, or show a real dialog). Compiled code only
awaits where a procedure can reach such a call, so purely numeric procedures stay synchronous
and fast; see [Compiled or interpreted?](./choosing#host-calls-and-async).

## Forms and document events

A module of kind `form` is a class with a default instance of its own name, `Load` and `Unload`,
and the events `UserForm_Initialize`, `UserForm_QueryClose` and `UserForm_Terminate`. Its code runs
without a host. `createUserForm` gives each instance the object that draws it: members the module
does not declare (`Show`, `Caption`, the controls) go to that object, and the events it raises run
the module's handlers, also while the macro waits on a modal `Show`:

<<< @/examples/forms.ts

<<< @/examples/forms.output.txt [output]

| Option           | What it does                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `createUserForm` | The object behind each form instance.                                                                          |
| `unloadUserForm` | Closes a form once `UserForm_QueryClose` accepted `Unload`; answers whether it was visible.                    |
| `lazyUserForms`  | Document modules that stand for a form: `UserForm_Initialize` runs the first time the macro uses one.          |
| `takeHostEvents` | Document events your host queued while a statement waited on it. Their handlers run before the next statement. |
| `dataStructs`    | External data types plain Basic can create with `New`, each with a function that makes one.                    |
| `maxDataStructs` | The most of those one run may create (default 4096).                                                           |
| `maxObjects`     | The most objects of the project's classes one run may make (default 10 million). One more raises error 7.      |

## Results and errors

`run` resolves with a `VbaRunResult` and never throws for something the macro did. Its `status`
says how the run ended: `completed`, `end` (an `End` statement), `stop`, `compile` (the
procedure cannot run because its module has a compile error), `runtime` (an untrapped VBA error),
`limit` or `cancel`.

<<< @/examples/results-and-errors.ts

<<< @/examples/results-and-errors.output.txt [output]

- A compile error keeps only its own module from running: `Oops` reports `canRun: false`, the
  procedures of `Module1` run.
- An untrapped run-time error reports its VBA number and description and, with line tracking,
  the module and line where it was raised.

`On Error` works as in VBA, with the same rules in both executors:

<div class="pair">

<<< @/examples/vba/errors.bas [errors.bas]

<<< @/examples/vba/errors.output.txt [what it prints]

</div>

## Interactive debugging

`debugger` pauses a run at breakpoints, on request and after each step, and lets you look into it. The
option and what it calls are those of vba-interpreter's `createInterpreter`, so one debugger serves
both executors. Enable it only for someone who may read the project's code and data: the source does
not tell whether its document is locked.

<<< @/examples/debugger.ts

<<< @/examples/debugger.output.txt [output]

A program with a debugger is compiled as a debug build: each statement checks for a pause and every
procedure is asynchronous, so it runs slower. Without the option the generated code is unchanged.
`program.supportsDebugger` tells a host whether the option was there to use: `true` from
`compileProgram` and in a standalone module compiled with `debugger: true`, else `false`.

| Setting        | What it does                                                                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onPause`      | Receives the pause (`reason`, `stack`) and an `inspector`; answers a command, directly or later.                                                                                             |
| `breakpoints`  | Up to 1,024 pairs of a module name and a physical source line, counted from 1.                                                                                                               |
| `breakOnEntry` | Pause at the first statement of each run.                                                                                                                                                    |
| `shouldPause`  | A synchronous question at each statement: answer `true` once to pause there.                                                                                                                 |
| `settings`     | Called as each run, event or host callback starts. Returns `breakOnEntry` and `breakpoints` for it (what it leaves out comes from the static ones), or `undefined` to run without debugging. |

The `reason` is `entry`, `breakpoint`, `pause`, `step`, `stop` (a `Stop` statement, which then falls
through) or `assert` (a false `Debug.Assert`, after your `assertFailed` was told). The `stack`
starts at the innermost frame and copies the scalar parameters, result, locals and Static variables
of up to 32 frames; objects, arrays and records are left out, and taking it runs no code. An object
that a procedure's variables held terminates after the procedure left the stack, so a pause in its
`Class_Terminate` shows only the procedure's callers.

| Command    | Effect                                                           |
| ---------- | ---------------------------------------------------------------- |
| `continue` | Resume until the next pause.                                     |
| `stepInto` | Pause at the next statement, also inside a called procedure.     |
| `stepOver` | Pause at the next statement of this procedure or of its callers. |
| `stepOut`  | Pause at the next statement of a caller.                         |
| `stop`     | End the run with status `stop`; module state is kept.            |

The `inspector` works until you answer. `frame` is an index into `stack`, 0 by default:

- `variables(frame?)` lists the frame's variables with one level of the contents of arrays, records
  and instances. It runs no code.
- `evaluate(expression, frame?)` gives the value of a VBA expression in the frame's scope. It may
  call the program's procedures and your objects.
- `assign(statement, frame?)` runs one assignment: `n = 5`, `Set c = Nothing`.

Both answer `{ ok: true, result }` or `{ ok: false, number?, message }`, and are compiled, audited
and limited like the program itself. A pause counts against the run's time limit; cancelling the run
or disposing the program ends it. A callback that throws or answers no command ends the run with
error 51, which `On Error` does not trap. Do not wait for another run of the same program inside
`onPause`: it queues behind the paused one.

Every procedure of a debug build can wait, so no pause is marked `synchronous` or deferred, as some
are in the interpreter; `deferSynchronous` is accepted and changes nothing. `compileToModule`
takes [`debugger: true`](#a-standalone-program).

## A standalone program

`compileToModule(options)` writes the compiled program as one ES module (`program.js`) that
imports nothing: it carries the part of the runtime it uses, and exports `createProgram` with
the same host API as `vba-to-js/host`. Ship it to a browser, a Worker or a server and run it
there without vba-to-js installed. `compileToModule` takes only the names of the host objects
(`globals: ['Application']`, and `documentObjects` and `dataStructs` likewise; `true` for
`createUserForm`, `takeHostEvents` and `globalObject`); `createProgram` takes the objects. A macro
that names members of its application directly (`Range("A1")`, `ActiveSheet`, `xlUp`) needs
`globalObject: true`: a name declared nowhere is then looked up on that object when it runs, where
it is otherwise a compile error:

<<< @/examples/compile-to-module.ts

<<< @/examples/compile-to-module.output.txt [output]

With `debugger: true` the module is a debug build, and `createProgram({ debugger })` takes the
debugger described above: breakpoints, steps, the stack and the variables work the same. The module
carries no compiler, so `evaluate` knows the variables of the paused procedure, `Me`, members, elements,
literals and operators, and `assign` stores into a variable. Anything else answers with a message.

The [command line](./cli) does the same with `vba-to-js compile`.

Next: [files and the platform](./files).
