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
  object, a dynamic array) does not compile, as in Excel.
- `VarPtr`, `StrPtr`, `ObjPtr` and `AddressOf` give numbers that can be compared and tested for
  zero. Nothing can read memory through them.
- `v + 1`, `(v) & "a"` and the like, `v` a Variant that holds an object of your own class, use the default
  member's value. Excel gives results that change from run to run, or crashes. With an object of the host, such
  as a Range, both agree.
- A date past the last one (31 December 9999) that is turned into text raises error 6 or 13. Excel raises 5.
- Excel prints an infinite Single as `inf`. Here it is `1.#INF`, and arithmetic with it raises error 6.
- Under `On Error Resume Next`, `x = a / 0` or an overflow leaves a Double or Single variable `x` infinite in Excel. Here
  `x` keeps the value it had. The error is the same, so a test of `Err.Number` behaves alike.
- `Set a.Item = list(1)` raises error 450 in Excel where `Item` is a Variant of a class and `list` a Variant that holds
  an array. Here it stores the object. A variable in between works in both.
- A `For Each` over a Collection that is released while the loop runs ends early in Excel, and a class whose
  `NewEnum` returns the `[_NewEnum]` of a local Collection gives no items at all. Here the loop goes through all of them.
- `Format(v)` with an empty Variant turns `v` itself into Null in Excel. Here `v` stays Empty.
- `Len(s + "a")`, a `+` of two texts, does not compile here. Excel accepts it; `Len(s & "a")` works in both.
- A record that a function returns lets go of its objects as soon as it has been used. Excel keeps them until the
  calling procedure ends.
- vba-interpreter does not yet follow the newest rules of Excel described here: the order in which objects end,
  arrays that stay locked after a jump out of `For Each`, variables read after a call, and the size of records.
- A member of your object that starts a run of the program and does not wait for it goes on as soon as a procedure of that run can
  wait. In vba-interpreter it goes on when the run waits or ends.
- An early-bound property store whose object index cannot be converted ends its temporary objects in another
  order than Excel. In translated code the temporary objects of any property store with several of them do.
- Translated code differs in more places, listed
  [with their reasons](../translation#what-does-not-translate-and-why).

- In a standalone module, [the debugger](./running#a-standalone-program) evaluates the variables of the paused
  procedure, members, elements, literals and simple operators, and assigns to variables. Variables of a module,
  constants and functions need the compiler, which the module does not carry.
- VBA written from TypeScript uses `Scripting.Dictionary` and often `VBScript.RegExp`, which only Windows has.
  Translated `fetch` uses `MSXML2.ServerXMLHTTP.6.0`: to run it in the interpreter, add that class to the
  platform's `objects`.
- The limits of the shared language engine (`GetStandardStream` without a console) are on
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

In the list of `Print #`, `Write #` and `Debug.Print` every call runs before the variables are read. An argument
that calls something reads its variables after its calls when another parameter follows it. Elsewhere a declared
Integer, Long, Byte, Currency, LongLong or Boolean is read where it stands (`e = e + Inc(e)`), and other types
after the call.

Office reads a bare variable after the calls to its right (`d & Inc(d)` shows the new `d`) and can run the
right-hand call of an arithmetic operator or a comparison first. VBA written from TypeScript depends on neither.

Next: [the architecture](../architecture).
