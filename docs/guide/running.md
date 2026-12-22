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

## A standalone program

`compileToModule(options)` writes the compiled program as one ES module (`program.js`) that
imports nothing: it carries the part of the runtime it uses, and exports `createProgram` with
the same host API as `vba-to-js/host`. Ship it to a browser, a Worker or a server and run it
there without vba-to-js installed. `compileToModule` takes only the names of the host objects
(`globals: ['Application']`, and `documentObjects` and `dataStructs` likewise; `true` for
`createUserForm` and `takeHostEvents`); `createProgram` takes the objects:

<<< @/examples/compile-to-module.ts

<<< @/examples/compile-to-module.output.txt [output]

The [command line](./cli) does the same with `vba-to-js compile`.

Next: [files and the platform](./files).
