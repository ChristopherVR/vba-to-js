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

Names translate one to one, so the reverse can restore each of them. A plain name stays as it
is; a name whose stem (without trailing underscores) is a reserved word gets one more `_`
(`class` is `class_`, `class_` is `class__`); any other name, which only a bracketed name can be,
is escaped: `$$`, then each character outside `[A-Za-z0-9_]` as its code point in hex between
dollars (`[a b]` is `$$a$20$b`, `[$$x]` is `$$$24$$24$x`).

Names the translator makes up step aside for the program's own: the `catch` parameter, the state
machine's `state`, `handler`, `handling` and `returns`, `result`, class factories (`newPoint`),
setters (`let_Total`), `get_`, `let_` and `set_` functions and hoisted `Static` variables
(`Tick_n`). When the VBA spells one of them, the made-up name gets a number (`e2`, `state2`,
`newPoint2`). Helpers and the host object are imported under an alias (`vba_vbAdd`,
`host as vba_host`).

A module is not translated, with a `name` error, when its name is not a VBA identifier, repeats
another module's name, or is named like one of the output's own files (`host`, or whatever
`hostImport` names, and `vba-helpers`, in any case).

Members whose names mean something to JavaScript (`constructor`, `__proto__`, `prototype`,
`call`, `apply`, `bind`, `toString` and the like) are read, written and called only through the
`vbMember`, `vbSetMember` and `vbCall` helpers. These answer only for a member the object or its
class defines, never reach `Function`, `eval`, `Object` or the like, and raise error 438
otherwise. This holds for objects made in another realm too (an iframe's, a `vm` context's). A
method read without parentheses is called, as VBA does. The [translation
reference](../translation#safety) lists the rules exactly.

The guard covers lookups, not the values your host chooses to return: a host object whose
property, getter or `Proxy` hands out `Function` (or an object that reaches it) gives that value
to the macro. Give translated code only host objects whose members return what VBA code may hold.

## Host objects

Excel's `Range`, `Worksheets` and `Application` (and Word's and PowerPoint's globals) are not part
of VBA: they come from the application. Translated code reads them from a `host` object that you
supply in a module of your own (`./host` by default, see the `hostImport` option; `./vba-host` in a
project that has a module called `Host`, whose own file is `Host.ts`). Its members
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
