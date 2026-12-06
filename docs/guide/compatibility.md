---
title: What is supported
description: The VBA the compiler runs, how that is checked against Excel, and what it refuses.
---

# What is supported

The compiler supports the VBA that vba-interpreter supports: it uses vba-interpreter's parser,
binder and runtime library, and adds only the translation of statements and expressions to
JavaScript. Standard, class and document modules, user-defined types, `With`, `For Each`,
`Select Case`, `GoTo` and `GoSub`, `On Error` with `Resume`, events with `WithEvents` and
`RaiseEvent`, `Implements`, `Static` variables, optional and ParamArray arguments, ByRef
arguments of every kind, and `Class_Terminate` on the last reference all compile.

## Checked against Excel

vba-interpreter keeps a conformance corpus: macros whose output was captured from real Excel
through its documented automation, with the expected output, result and final error of each.
The compiler runs every case of that corpus in its test suite. The cases it fails are listed
here, generated from the suite's list (which may only shrink):

<!--@include: ../_generated/known-failures.md-->

See vba-interpreter's
[conformance page](https://christophervr.github.io/vba-interpreter/guide/conformance) for the
corpus itself and how the expected values are captured.

These samples print the same with both executors (the documentation tests check it):

<div class="pair">

<<< @/examples/vba/text.bas [text.bas]

<<< @/examples/vba/text.output.txt [what it prints]

</div>

<div class="pair">

<<< @/examples/vba/records.bas [records.bas]

<<< @/examples/vba/records.output.txt [what it prints]

</div>

## What is refused

Statements and functions that would reach the machine raise the error a VBA user would
recognise, at run time, so the rest of the module still runs:

<<< @/examples/refused.ts

<<< @/examples/refused.output.txt [output]

A `Declare` statement is reported as a diagnostic ("Declare statements are not supported in this
environment") and calling the procedure raises error 445. `CreateObject` and `GetObject` always
raise error 429: a host offers its objects through `globals` or its global object instead.

## Order of evaluation

The compiler follows Office where VBA leaves an order unspecified: a store into a declared array
or an early-bound `Property Let` evaluates the right side before the indexes, a Variant holding
an array or a late-bound `Let` evaluates the indexes first, and assigning one user-defined type
variable to another copies its fields into the existing record.

Next: [the architecture](../architecture).
