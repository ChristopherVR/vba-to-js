---
title: Back to VBA
description: Turn translated or hand-written TypeScript back into VBA modules, the substitutes the reverse translator writes for what VBA lacks, and how faithful the round trip is.
---

# Back to VBA

The reverse translator writes TypeScript back as VBA modules, in the format the VBA editor
imports (`Attribute VB_Name` first, `.bas` for a module, `.cls` for a class, `.frm` for a form). It reads two kinds of
TypeScript: what the [translator](./translate) wrote, and hand-written TypeScript, where what VBA
has no form for is written as a substitute that does the same job. So a team can move a macro to TypeScript, keep working on it there, and still
hand a VBA module to the people who need one.

## Write TypeScript back as VBA

<<< @/examples/reverse-module.ts

<<< @/examples/reverse-module.output.txt [output]

The types come from the declarations: `Long` and `Double` are the helpers' type aliases, a
parameter typed `Ref<T>` becomes `ByRef` and any other becomes `ByVal`, a `for` loop over a
counter becomes `For ... Next`, and `return` in a function becomes an assignment to the
function's name. The module is named after the file, or after an `Attribute VB_Name` pragma.

`reverseModules(inputs, options)` takes several files at once. The options are `helpersModule`
(the specifier translated code imports the helpers from, `vba-to-js/helpers` by default),
`indent` (four spaces, as the VBA editor uses) and `newline` (`\r\n`, as VBA exports modules).

## The TypeScript it reads

The reverse reads two kinds of TypeScript. A file with a `// @vba` pragma, or one that imports
the helpers, is the translator's: its types are VBA's (`Long`, `Currency`, `Variant`) and it
comes back as the VBA it came from. Any other file is plain TypeScript, read with TypeScript's
meaning: `number` is a `Double`, an array a Variant holding a VBA array, an object literal a
`Scripting.Dictionary`.

What VBA has a form for is written directly:

- functions, with typed parameters (`Ref<T>` for ByRef), defaults (`Optional`), a rest parameter
  (`ParamArray`) and a return type, and `void` for a Sub;
- `let` and `const`, typed or with the type of their value;
- `if`, `switch`, `for` over a counter, `while`, `do ... while`, `for ... of` over an array or
  collection, `break` out of a loop;
- enums, interfaces with only fields (a VBA `Type`), and classes with fields, a constructor,
  getters and setters (`Property Get/Let/Set`) and methods; `x instanceof C` is `TypeOf x Is C`;
- calls of the helpers, which become VBA's library calls (`Format`, `UCase`, `Err.Raise`);
- `throw new Error(message)`, which becomes `Err.Raise`;
- `// @vba` comments, which carry lines with no TypeScript form (`Option Explicit`, an
  `On Error` statement, a label) through the translation and back.

Two things are written verbatim, by design: `// @vba` pragma lines and the text of
`notTranslated(...)` calls are VBA the translator kept, and the reverse writes them back as they
are. Reverse only TypeScript you would trust as VBA. Each generated module is parsed again
before it is returned. Its procedure names, kinds and visibility must match the translation plan.

A variable whose TypeScript name is not one the translator writes (`$$x`, `_tmp`, `class`) gets
a `name` warning, and two variables that would become one VBA name in the same scope (`x` and
`$$x`, `Y` and `y`) get a `name` error.

## Substitutes

TypeScript that VBA has no form for, but whose job VBA can do in another shape, is written as
that substitute, with a `substitute` warning at its TypeScript line and column that names any
difference in behaviour. A closure becomes an object with an `Apply` method and an environment
class for the variables it shares, `for ... in` a `For Each` over the keys, `xs.map(f)` a loop:

<<< @/examples/reverse-outside.ts

<<< @/examples/reverse-outside.output.txt [output]

Procedures a substitute needs (`TsSupport.MakeFunction`, `TsSupport.ArrayPush`, ...) go into a
`TsSupport` module written beside the program, with only the ones it uses, and a closure's
classes into `<Module>Fn` and `<Module>Env` class modules. Every substitute is tested by running
the VBA in vba-interpreter and comparing what it prints with what the TypeScript prints. The programs are
also run in Excel before a release.

VBA copies an array where TypeScript shares it. A changed array is stored back under its other names. Where that
cannot be done, as with a list of handlers that a stored function changes, the array lives in an object of a small
class module, `SharedList`, that is written beside the others. An error is reported only for arrays that TypeScript
itself makes, such as a rest parameter; changing a copy avoids it. Generators and callbacks that
the translator cannot follow are not checked. A private field whose array is changed from outside its class
becomes `Public`.

Functions, variables and class members can have the names of VBA's own (`join`, `left`, `format`): the generated
code writes `VBA.Join` where it means the library.

Variables named `kept` hold a value that a later part of the same expression changes, so that it is read in
TypeScript's order. Writing the change as a statement of its own in TypeScript removes them.

For dense typed arrays, `indexOf`, `includes` and `lastIndexOf` accept a finite numeric
starting index. Negative positions count from the end, and fractions truncate toward zero.
An omitted `lastIndexOf` start searches from the end; explicitly passing `undefined`
starts at index zero.

For typed strings and dense typed arrays, `at` accepts finite numeric positions. A negative
position counts from the end after truncation toward zero. Strings return one UTF-16 code
unit; either receiver returns Empty (TypeScript `undefined`) outside its bounds. String
`charAt` does not count from the end and returns an empty string out of bounds.

<!--@include: ../translation.md#substitutes-->

Classes can extend `Error`, `Map`, `Set` and `Array`, use `new.target` and computed names that are constants, and
carry decorators that are functions of the program. A caught error is the object that was thrown; an error
VBA raises itself is a plain `Error`. Decorators are applied when the class is translated; those from a library,
those on parameters and the older experimental form are reported.

Regular expressions become `VBScript.RegExp` objects. When a program uses something that object lacks, such as
lookbehind, `\p{...}` or `lastIndex`, the support module brings a matcher of its own. BigInts have any size, and
JSON keeps every digit of a number.

Promises and timers run from a queue in `TsSupport`. A procedure that VBA calls runs what is left in the
queue before it ends, so it returns after its last timer.

## What stays an error

A construct with no meaningful VBA rendering is a `subset` error with the TypeScript line and
column; it is written as a `' (not converted: ...)` comment and the rest of the module is still
written. The message says why, and what to write instead (`eval` in the example above):

<!--@include: ../translation.md#refusals-->

A hand-written class, and the VBA class module it becomes:

::: code-group

<<< @/../src/reverse/__golden__/Account.ts.txt{ts} [Account.ts]

<<< @/../src/reverse/__golden__/Account.cls.txt{vb} [Account.cls]

:::

## The round trip

VBA translated to TypeScript and back comes back as the same program. The text can differ in
ways VBA does not care about, such as `Next i` written as `Next`:

<<< @/examples/round-trip.ts

<<< @/examples/round-trip.output.txt [output]

The test suite checks this on every module of the conformance corpus, comparing the parsed
programs rather than the text. A module comes back

- **exact**: the same tokens and comments, apart from keyword case, spacing and blank lines;
- **equivalent**: the same program once forms VBA treats alike are normalised (`Dim a, b` and two
  `Dim` statements, `x.Item(k)` and `x(k)`, a one-line and a block `If`);
- **different**: anything else.

All 395 program modules in the current corpus come back exact or equivalent. The suite
tracks structural differences in the following list.

<!--@include: ../_generated/roundtrip-different.md-->

All 281 round-tripped cases match the recorded Excel results. The suite tracks any
remaining differences in output separately.

<!--@include: ../_generated/roundtrip-behaviour.md-->

Use `naming: 'keep'` (the default) when you translate code you mean to bring back: camel-cased
names are not changed back.

Next: [the command line](./cli).
