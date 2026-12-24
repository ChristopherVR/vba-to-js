---
title: The helpers
description: The small library translated TypeScript imports for the parts of VBA JavaScript does not have, and how to configure it.
---

# The helpers

JavaScript has no `Format`, no `Err` object, no arrays with a lower bound of 1 and no ByRef
arguments. Translated code gets them from the helpers, a small library whose functions keep
their VBA names and compute what VBA computes. They come in two forms:

- **Standalone** (the default): the translation includes `vba-helpers.js`, just the helpers the
  project uses, and imports it from `./vba-helpers.js`. The project needs nothing installed;
  regenerate the file when you translate again.
- **The package**: with `helpers: 'import'`, modules import `vba-to-js/helpers`, and the
  project depends on vba-to-js.

Both have the same names and behaviour. The example below uses the package.

<<< @/examples/helpers.ts

<<< @/examples/helpers.output.txt [output]

## What is in it

| Group               | Helpers                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Types               | `Long`, `Integer`, `Double`, `Currency`, `Variant` and the other VBA types as TypeScript aliases; `VbObject` for late-bound objects |
| Values              | `Empty`, `Null`, `Nothing`, `VbDate`, `dateLit` for date literals                                                                   |
| ByRef               | `Ref<T>`, `ref`, `refItem` and `refProp`                                                                                            |
| Arrays              | `newArray` (with bounds), `ReDim`, `ReDimPreserve`, `Erase`, `LBound`, `UBound`, `ArrayOf`                                          |
| The library         | `Len`, `Mid`, `InStr`, `Replace`, `Format`, `Round`, `CDate`, `DateAdd`, `Val`, `IIf` and the rest, under their VBA names           |
| Conversions         | `asLong`, `asCurrency`, `asString` and friends: the conversion VBA does when a value is stored                                      |
| Operators           | `vbAdd`, `vbEq`, `Concat`, `IntDiv`, `vbDiv`, `Like` and the others, for Variant operands and VBA's rounding and overflow rules     |
| Objects             | `Err`, `Debug` (with print zones), `Collection`, `VbEvent` for events                                                               |
| Constants           | `vbCrLf`, `vbTab`, `vbYesNo` and VBA's other built-in constants                                                                     |
| Option Compare Text | `Text`: the string functions and comparisons with VBA's text comparison                                                             |

Relational helpers such as `vbEq`, `vbLt` and `Like` return `Null` if either operand is `Null`, not
`false`. Use `isTrue(result)` for a branch check so that it treats `Null` as false, as VBA does.
The translator adds that check where it generates a branch from a nullable comparison.

The [API reference](/api/helpers/) lists every helper with its signature.

## Configuring them

`configureHelpers(options)` (exported by `vba-helpers.js` too) sets what the helpers share: where `Debug.Print` writes, the MsgBox
and InputBox dialogs (`ui`), the regional settings (`locale`, which `Format`, `CDate` and `Str`
follow), the clock and time zone, and `Environ`. A `LongLong` or `Currency` that a
JavaScript number cannot hold raises error 6 where it leaves translated code; `roundNumbers: true` rounds it
instead. It starts a fresh session each time: `Err` is
cleared and `Rnd` starts again from VBA's initial seed, so a test can call it before each case.

By default `Debug.Print` writes nowhere and MsgBox has no dialog to show; a program that needs
them configures the helpers once at start-up.

## Why a library and not plain JavaScript

Most translated code uses plain JavaScript: typed numbers use `+` and `<`, strings use template
literals and `===`, loops are `for` loops. The helpers appear only where JavaScript would give a
different answer: VBA rounds half to even and on stores into whole-number types, compares
strings by its own rules, raises error 6 on overflow, and treats `"1" + 2` in a Variant as 3.
Using a helper there keeps the translated program's behaviour the same as the VBA it came from.

Next: [back to VBA](./reverse).
