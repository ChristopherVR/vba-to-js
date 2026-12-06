---
title: How VBA becomes TypeScript
description: Modules, classes, types, error handling, ByRef arguments and host objects, each shown as VBA next to the TypeScript the translator writes.
---

# How VBA becomes TypeScript

Each example on this page is a VBA module and the TypeScript the translator writes for it today
(switch between them with the tabs). They are the translator's own test files (the `__golden__`
folder of `src/translate`), so the page cannot drift from what the code does. They use the
default, standalone output, so they import `./vba-helpers.js`, the helpers file written next to
them.

## Modules, procedures and loops

A standard module becomes a TypeScript module. `Public` members are exported, `Private` ones are
not. A Function's result variable becomes `return`, a `For` loop a `for` loop, `Select Case` an
`if` chain or a `switch`, and integer division (`\`) a helper, since JavaScript has none. `Option`
and `Attribute` lines are kept as `// @vba` comments so the [reverse translator](./reverse) can
write them back.

::: code-group

<<< @/../src/translate/__golden__/standard.bas [Standard.bas]

<<< @/../src/translate/__golden__/standard.ts.txt{ts} [Standard.ts]

:::

## Classes, properties and events

A class module becomes an exported class. `Class_Initialize` becomes the constructor,
`Property Get` and `Property Let` become a getter and a setter, and an `Event` becomes a
`VbEvent` field that `RaiseEvent` raises and a `WithEvents` variable listens to.

::: code-group

<<< @/../src/translate/__golden__/Counter.cls [Counter.cls]

<<< @/../src/translate/__golden__/Counter.ts.txt{ts} [Counter.ts]

:::

## Types and enumerations

A `Type` becomes an interface and a `newPoint()` factory that fills in VBA's default values; an
`Enum` becomes an enum with the same values.

::: code-group

<<< @/../src/translate/__golden__/records.bas [Records.bas]

<<< @/../src/translate/__golden__/records.ts.txt{ts} [Records.ts]

:::

## ByRef arguments

VBA passes arguments by reference unless they say `ByVal`. A parameter the procedure writes
arrives as a `Ref<T>` cell, and callers pass `ref` cells (or `refItem` for an array element, or
`refProp` for a property); a parameter the procedure only reads stays a plain value. Arrays keep
their declared bounds (`newArray('Long', [1, 3])`).

::: code-group

<<< @/../src/translate/__golden__/byref.bas [ByRefs.bas]

<<< @/../src/translate/__golden__/byref.ts.txt{ts} [ByRefs.ts]

:::

## Error handling

`On Error GoTo` with an `Exit` before its handler becomes `try` and `catch`, and the `Err` helper
holds the error as VBA's `Err` object does. `On Error Resume Next` wraps each statement it covers.
Jumps the translator cannot turn into blocks become a labelled state machine that does exactly
what the jumps did, with no diagnostic; only a jump the state machine cannot express gets an
`unstructured` diagnostic, and what it cannot translate at all is reported and raises error 445.

::: code-group

<<< @/../src/translate/__golden__/errors.bas [Errors.bas]

<<< @/../src/translate/__golden__/errors.ts.txt{ts} [Errors.ts]

:::

## Names

A VBA name that is a valid JavaScript identifier is kept as it is. A reserved word gets `_`
(`class` becomes `class_`), and a bracketed name that is not an identifier is escaped so the
reverse translator can restore it (`[a b]` becomes `$$a$20$b`). A module name that is not a VBA
identifier, or that repeats another module's name, is reported with a `name` error and that
module is not translated.

Late-bound members whose names mean something to JavaScript (`constructor`, `__proto__`,
`prototype`, `call`, `toString` and the like) are read and written through the `vbMember` and
`vbSetMember` helpers, which raise error 438 unless the member is the object's own data property.

## Host objects

Excel's `Range`, `Worksheets` and `Application` (and Word's and PowerPoint's globals) are not part
of VBA: they come from the application. Translated code reads them from a `host` object that you
supply in a module of your own (`./host` by default, see the `hostImport` option). Its members
are late-bound, so `host` can be a real automation bridge, a test double or an object model of
your own.

::: code-group

<<< @/../src/translate/__golden__/host.bas [HostCalls.bas]

<<< @/../src/translate/__golden__/host.ts.txt{ts} [HostCalls.ts]

:::

## How faithful it is

The translator's test suite translates every case of the conformance corpus (VBA whose output was
captured from real Excel), runs the TypeScript and compares what it prints. These cases print
something different today, with the reason; the list comes from the suite, which may only shrink
it:

<!--@include: ../_generated/translate-known.md-->

For the type mapping, every statement form and what does not translate and why, in one page,
see the [translation reference](../translation).

Next: [the helpers](./helpers) translated code imports.
