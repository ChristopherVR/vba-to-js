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
| `modules`                                    | The module texts: `standard`, `class` and `document` modules, by name.                                                                                 |
| `globals`, `globalObject`, `documentObjects` | Your objects: names the code can use directly, an object whose members are global (as Excel's `Application`), and the objects behind document modules. |
| `session`                                    | `Debug.Print`, `MsgBox` and `InputBox`, the locale, the clock and `Environ`.                                                                           |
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
(`globals: ['Application']`, and `documentObjects` likewise); `createProgram` takes the objects:

<<< @/examples/compile-to-module.ts

<<< @/examples/compile-to-module.output.txt [output]

The [command line](./cli) does the same with `vba-to-js compile`.

Next: [the generated code](./generated-code).
