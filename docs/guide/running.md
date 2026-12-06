---
title: Running compiled programs
description: Give a compiled program your objects, run macros, read results and errors.
---

# Running compiled programs

A compiled program is a `VbaProgram`, the contract vba-interpreter defines for every executor.
This page shows the parts you use most: your objects, results and errors. The contract itself is
documented in the
[vba-interpreter guide](https://christophervr.github.io/vba-interpreter/guide/running).

## Options

`compileProgram(options)` accepts every option of `createInterpreter`, plus one of its own:

| Option                                      | What it does                                                                                                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules`                                   | The module texts: `standard`, `class` and `document` modules, by name.                                                                                   |
| `globals`, `globalObject`, `documentObjects` | Your objects: names the code can use directly, an object whose members are global (as Excel's `Application`), and the objects behind document modules. |
| `session`                                   | `Debug.Print`, `MsgBox` and `InputBox`, the locale, the clock and `Environ`.                                                                              |
| `limits`, `signal`, `isCancelled`           | The bounds of each run, and two ways to cancel one ([Sandbox and limits](./sandbox)).                                                                     |
| `lineInfo`                                  | Compiler only: track the line of each statement so errors report where they happened (default `true`, see [The generated code](./generated-code#line-tracking)). |

## Your objects

Host objects are written with vba-interpreter's runtime (`hostClass`, or the `VbaObject`
protocol directly), and the compiled program calls them exactly as the interpreter does. This
example uses the small spreadsheet built in vba-interpreter's
[host objects guide](https://christophervr.github.io/vba-interpreter/guide/host-objects#a-worked-example-a-small-spreadsheet):

<<< @/examples/host-objects.ts

<<< @/examples/host-objects.output.txt [output]

A host member may return a Promise (to ask a server, or show a real dialog). Compiled code only
awaits where a procedure can reach such a call, so purely numeric procedures stay synchronous
and fast; see [Interpreter or compiler?](./choosing#host-calls-and-async).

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

Next: [the generated code](./generated-code).
