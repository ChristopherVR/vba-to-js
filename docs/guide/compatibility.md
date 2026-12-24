---
title: What is supported
description: The VBA the compiler runs, how that is checked against Excel, and what it refuses.
---

# What is supported

The compiler reads VBA with the same parser and VBA rules as vba-interpreter, so the two support
the same language. Standard, class and document modules, user-defined types, `With`, `For Each`,
`Select Case`, `GoTo` and `GoSub`, `On Error` with `Resume`, events with `WithEvents` and
`RaiseEvent`, `Implements`, `Static` variables, optional and ParamArray arguments, ByRef
arguments of every kind, and `Class_Terminate` on the last reference all compile.

## Checked against Excel

A conformance corpus holds macros whose output was captured from real Excel through its
documented automation, with the expected output, result and final error of each. The compiler
runs every case in its test suite. The cases it fails are listed here, generated from the
suite's list (which may only shrink):

<!--@include: ../_generated/known-failures.md-->

The translator runs the same corpus through TypeScript; its list is on
[How VBA becomes TypeScript](./translation#how-faithful-it-is).

The corpus and how its expected values are captured are described on the
[conformance page](https://christophervr.github.io/vba-interpreter/guide/conformance) of
vba-interpreter, which shares it.

These samples print the same compiled and interpreted (the documentation tests check it):

<div class="pair">

<<< @/examples/vba/text.bas [text.bas]

<<< @/examples/vba/text.output.txt [what it prints]

</div>

<div class="pair">

<<< @/examples/vba/records.bas [records.bas]

<<< @/examples/vba/records.output.txt [what it prints]

</div>

## What is refused

Without a [platform](./files), statements and functions that would reach the machine raise the
error a VBA user would recognise, at run time, so the rest of the module still runs:

<<< @/examples/refused.ts

<<< @/examples/refused.output.txt [output]

Given a platform, the file statements and functions run over the files it grants. `Declare`d
procedures, `Shell`, `SendKeys` and `AppActivate` run the functions the platform gives for them,
and the registry settings functions its settings store. Without those, a `Declare` statement is
reported as a diagnostic ("Declare statements are not supported in this environment") and
calling the procedure raises error 445, as does `Shell`. `CreateObject` makes
the built-in `Scripting.Dictionary`, `VBScript.RegExp` and `Scripting.FileSystemObject` (whose
file members use the platform) and objects the platform's `objects` option adds; any other class
raises error 429, and a host offers its own objects through `globals` instead.

## Known limits

- Forms are not drawn: a form module runs as an object, and [the host shows it](./running#forms-and-document-events).
- `LSet` between different user-defined types that hold references (a variable-length String, a Variant, an
  object, a dynamic array) raises error 445, as it would copy pointers.
- `VarPtr`, `StrPtr`, `ObjPtr` and `AddressOf` give numbers that can be compared and tested for
  zero. Nothing can read memory through them.
- Excel ends the objects a procedure's variables hold in an order that depends on the names of the
  variables. Here they end in the reverse order of their declarations.
- A typed Long or Integer plus a typed Date past the last date (31 December 9999) raises error 6. Excel
  stores a Date it cannot print.
- `(v) + 1`, `(v) & "a"` and the like, `v` a Variant that holds an object, use the default member's value.
  Excel drops the operator and gives that value alone.
- `Len` and `LenB` of a record give a Long, and `Len(x) * 10000` counts in Long. Both are an Integer in
  Excel, where the product raises error 6 past 32,767.
- `Len` of an expression that is no variable, such as `Len(5)`, works. Excel refuses to compile it.
- `sg = 1E+39`, `sg` a Single, leaves `sg` as it was under `On Error Resume Next`. Excel leaves infinity.
- `Select Case "-1"` matches `Case (a = b)` when the comparison is True. Excel compares them as text.
- A few rare statements do not do what vba-interpreter does. Compiled code differs in two:
  - The objects made for a late-bound property store such as `Make(1).Item(Make(2), Make(3)) = Make(4)`
    terminate in another order when the store fails or takes two of them as arguments.
  - A member of your object that starts a run of the program and does not wait for it goes on as soon
    as a procedure of that run can wait. In the interpreter it goes on when the run waits or ends.

  Translated code differs in more places, listed
  [with their reasons](../translation#what-does-not-translate-and-why).

- In a standalone module, [the debugger](./running#a-standalone-program) evaluates only the names of
  variables: other expressions and assignments need the compiler, which the module does not carry.
- VBA written from TypeScript uses `Scripting.Dictionary` and often `VBScript.RegExp`, which only Windows has.
  Translated `fetch` uses `MSXML2.ServerXMLHTTP.6.0`: to run it in the interpreter, add that class to the
  platform's `objects`.
- The limits of the shared language engine (`LSet` between different records that hold references,
  `GetStandardStream` without a console) are on
  [vba-interpreter's page](https://christophervr.github.io/vba-interpreter/guide/compatibility).

## Order of evaluation

The compiler follows Office where VBA leaves an order unspecified: a store into a declared array
or an early-bound `Property Let` evaluates the right side before the indexes, a Variant holding
an array or a late-bound `Let` evaluates the indexes first, and assigning one user-defined type
variable to another copies its fields into the existing record.

`Mid(list(F()), G(), N()) = H()` runs `F`, `G`, `N`, then `H`, as desktop Excel was seen to do, and
`MidB` is the same. An index out of bounds raises error 9 before `G` runs, and the element is read
after `H`, so a change that `H` makes to it counts. A record's field in an element
(`Mid(rows(F()).Name, G()) = H()`) follows the same order, which was not compared with Excel.

Office reads a bare variable after the calls to its right (`d & Inc(d)` shows the new `d`) and can run the
right-hand call of an arithmetic operator or a comparison first. VBA written from TypeScript depends on neither.

Next: [the architecture](../architecture).
