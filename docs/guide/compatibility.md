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
- Each argument of a call is converted to its parameter's type as it is evaluated. When that fails, the
  arguments after it are not evaluated, where vba-interpreter evaluates all of them first. Translated
  code does the same.
- A few rare statements do not do what vba-interpreter does; translated code does the same as compiled
  code here unless noted, and none of them was compared with Office:
  - a field of a record given to a ByRef parameter by a late-bound call (`x.Load r.Item`, `x` an
    `Object`) takes what the procedure writes, where the interpreter passes a copy;
  - `x.Item(F()) = G()` with `x` an `Object` that is Nothing runs `F` and `G` before it raises error 91;
  - `Erase` of a fixed array of records inside a `With` over one of its elements leaves the block
    with the old record;
  - `list = other`, where `list() As Variant` holds an array copied from one of another element
    type, is accepted, where the interpreter raises error 13;
  - in `Set x.Item(F()) = held(0)` the object is kept while `F` runs, also when `F` drops its last
    reference (compiled code only).
- [The debugger](./running#interactive-debugging) works with `compileProgram`; a standalone module
  (`compileToModule`) cannot be paused.
- The limits of the shared language engine (regional settings that were not compared with Office,
  a regular expression group that refers back to itself, `GetStandardStream` without a console) are on
  [vba-interpreter's page](https://christophervr.github.io/vba-interpreter/guide/compatibility).

## Order of evaluation

The compiler follows Office where VBA leaves an order unspecified: a store into a declared array
or an early-bound `Property Let` evaluates the right side before the indexes, a Variant holding
an array or a late-bound `Let` evaluates the indexes first, and assigning one user-defined type
variable to another copies its fields into the existing record.

Next: [the architecture](../architecture).
