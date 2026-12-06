---
title: Translation reference
description: The TypeScript each VBA construct becomes, the subset the reverse translator reads, what does not translate and why, and how close the round trip comes.
---

# Translation: VBA to TypeScript and back

`vba-to-js/translate` writes VBA modules as TypeScript a person could have written;
`vba-to-js/reverse` writes that TypeScript, or a hand-written subset, back as VBA. This page lists
the shapes each construct takes, what does not translate and why, and how close the round trip
comes on the vba-interpreter conformance corpus (programs whose output was captured in Excel).

## Output and helpers

Each module becomes one `.ts` file. VBA semantics JavaScript lacks (Variant arithmetic,
`Option Compare Text`, VBA arrays with bounds, `Err`, `Format`, dates, banker's rounding) come from
the helpers, thin wrappers over the same runtime the compiler uses.

- `helpers: 'standalone'` (the default): the result's `support` holds `vba-helpers.js`, the part
  of the helpers the project uses (tree-shaken, with `configureHelpers`), and `vba-helpers.d.ts`,
  the declarations of that same part and the type aliases the project imports.
  Modules import `./vba-helpers.js`, `./host.js` and `./Other.js`, so the project runs in any
  ES2022 engine once compiled, with nothing installed. Regenerate the helpers with the project.
- `helpers: 'import'` (or `helpersImport`): modules import `vba-to-js/helpers`; the project then
  depends on the vba-to-js package.

`configureHelpers({ locale, debug, ui })` sets the regional settings, the `Debug.Print` sink and
the dialogs (`MsgBox`, `InputBox`).

Options: `hostImport` (default `./host.js`), `hostGlobals` (names read from the host object),
`naming: 'camelCase'` (lower-cases procedures, variables and parameters; does not translate back
to the same VBA), `overflowChecks` (stores of whole-number arithmetic go through `CLng`/`CInt`, so
an overflow raises error 6), `sourceMap` (default true: a v3 map from the TypeScript to the VBA),
`constants` (`#Const` values).

## Types

| VBA                                                                              | TypeScript                                                    |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `Byte`, `Integer`, `Long`, `LongLong`, `Single`, `Double`, `Currency`, `Decimal` | the helper alias of the same name (`number`)                  |
| `String`                                                                         | `string`                                                      |
| `Boolean`                                                                        | `boolean`                                                     |
| `Date`                                                                           | `VbDate`                                                      |
| `Variant`                                                                        | `Variant`                                                     |
| `Object`, host classes (`Range`)                                                 | `VbObject` (`type Range = VbObject`)                          |
| a class module `C`                                                               | the class `C`                                                 |
| a user type `T`                                                                  | `interface T` and a factory `newT()` that fills the defaults  |
| an `Enum`                                                                        | a TypeScript `enum`                                           |
| `T()` (an array)                                                                 | `T[]`, created with `newArray('Long', [lower, upper], ...)`   |
| `ByRef x As T` that the procedure writes                                         | `x: Ref<T>` (`x.value`); unwritten ByRef parameters are plain |

Variables start at their type's initial value (`let n: Long = 0`). `Const` is `const`. `Static`
locals are hoisted next to their procedure as `Proc_name` (a module `let` or a class field).

A store converts as VBA does: `asLong(x)`, `asString(x)`, ... where the value may change. A Let
of an object (`x = obj` without `Set`, into a variable, an array element, a property or a
function's result) reads its default member, once, through `asVariant(obj, 'Value')`: error 91
for Nothing, 438 for an object without one and 450 for one whose default member needs arguments
(a Collection's `Item`), as Excel raises. The way back drops these
conversions. The translator names the default member when the object's class is in the project;
an object reached through `Object` or a Variant is read through a member named `_Default`,
`Value` or `Item`, so a project class whose default member has another name is read correctly
only through a variable of its class. A Variant that holds an object is stored as it is.

## Procedures and classes

- `Sub` and `Function` are functions with typed parameters; `Public` members are exported.
  `Optional` parameters take their default (`by: Long = 1`); `ParamArray` is a rest parameter.
  A function's result is `result` (returned at the end), or a direct `return` when the body
  allows it.
- A class module is a class: fields, `Property Get/Let/Set` as `get`/`set` accessors (methods
  `get_X`, `let_X`, `set_X` when they take arguments), `Class_Initialize` as the constructor.
  `Class_Terminate` is kept as a method `Class_Terminate()` that nothing calls: JavaScript has no
  deterministic destruction, and a diagnostic says so. `Implements IShape` becomes
  `implements IShape`, and `IShape_Area` the member `Area`. Events are `VbEvent` fields (`Changed.raise(v)`);
  `WithEvents` fields are hooked with `hookEvents`.
- Module variables another module writes get a setter (`let_Total(v)`), since ES module bindings
  are read-only for importers.

## Statements

- `If`, `Select Case` (a `switch` when every test is a constant, else an `if` chain on a `const
  selected`), `For` (a `for` with the bounds held in constants when they are not plain),
  `For Each` (`for ... of`, through `each()` for VBA collections), `Do`/`While` loops,
  `Exit For`/`Exit Do` (`break`), `Exit Sub`/`Exit Function` (`return`).
- `With x` is a block with a local constant (`const range = host.Range('B1')`).
- Host objects named in `hostGlobals` (`Application`, `Range`, `ActiveDocument`, ...) and names
  the project does not declare are read from `host`, imported from the module you supply.
- `ReDim`, `ReDim Preserve`, `Erase`, `Mid$ =`, `LSet`/`RSet`, `Debug.Print`, `RaiseEvent` have
  helpers of the same meaning. Comments and blank lines are kept where they were.

## Errors and jumps

- `On Error GoTo Handler` with the usual layout (a handler after an `Exit`, optionally a cleanup
  label it resumes to) becomes `try { ... } catch (e) { Err.capture(e); handler; Err.Clear(); }`.
- `On Error Resume Next` wraps each following statement in its own `try`/`catch`.
- `GoTo`, `GoSub`/`Return`, `On ... GoTo`, `Resume` and handlers that do not fit the `try` shape
  become a readable state machine (`let state = 'start'; machine: for (;;) switch (state)`). That
  is an exact translation, so it carries no diagnostic. A jump the state machine cannot express
  (into a block, `GoSub` inside a block) and `Resume` or `Resume Next` that must return to the
  statement that failed (the state machine does not track statements one by one) get an
  `unstructured` error diagnostic, and the code raises error 445 there. Nothing is translated
  silently wrong.

## What does not translate, and why

Each of these gets a diagnostic at its VBA span; the output raises error 445 where it cannot run.

- **Numeric Variant subtypes.** A translated number is a JavaScript number: `TypeName` of a whole
  number is `Long`, of a fraction `Double`; Byte, Integer, Single, Currency and Decimal subtypes
  of a Variant are not kept. Declared variables keep their type; only Variants lose it.
- **Fixed-length strings** (`String * 10`) are plain strings, not padded or cut.
- **Object lifetimes**: `Class_Terminate` does not run when the last reference goes.
- **Default members with arguments**, predeclared class instances (`VB_PredeclaredId`) and
  `NewEnum` enumerators of user classes.
- **`Resume` to the failing statement**, `Erl`, and `Resume Next` into a caller's statement.
- **Integer overflow** without `overflowChecks`; Null propagating through `And` and `Or`;
  `Option Base 1` for `Array()`.
- **Empty and Missing** are both `undefined`, so `IsMissing` of a passed Empty Variant is True.
- **File statements** (`Open`, `Print #`, `Input #`, `Get`, ...) need the program's file table
  and may wait on the file system, so they raise error 445; a compiled program runs them over a
  platform. The file functions (`Dir`, `Kill`, `FileLen`, ...) translate, over the platform given
  to `configureHelpers`, which must answer synchronously (a `MemoryFileSystem`).
- **Members of objects from `CreateObject`** (`Scripting.Dictionary`, `VBScript.RegExp`,
  `Scripting.FileSystemObject`) are not reachable as JavaScript members.

Node's type stripping (`node --experimental-strip-types`) cannot run a translated module that
declares an `Enum` (TypeScript `enum` needs a transform): use `--experimental-transform-types`, a
bundler or `tsc`.

## Safety

Translated code is ordinary JavaScript: it has no sandbox and no capability boundary, and runs
with the rights of whatever runs it. Translating a macro you do not trust and running the result
is running untrusted code; to run untrusted macros, use the compiler (`vba-to-js/compile`), and
see the README for what even that does not isolate.

What the translator guarantees is that text from the VBA source cannot become code on its own:

- every comment is written one `//` per line (a VBA comment continued with ` _` spans several),
  and U+2028 and U+2029 are written as `\u2028` and `\u2029`; `// @vba` kept lines likewise;
- every name is an identifier, and no two VBA names share one. A plain name stays as it is; a
  name whose stem (without trailing underscores) is a reserved word gets one more `_` (`class` is
  `class_`, `class_` is `class__`); any other name, which only a bracketed name can be, is
  escaped: `$$`, then each character outside `[A-Za-z0-9_]` as its code point in hex between
  dollars (`[a b]` is `$$a$20$b`, `[$$x]` is `$$$24$$24$x`). The reverse decodes exactly these
  spellings. Property names that are not identifiers are quoted (`'a b': Long`), and `__proto__`
  and `constructor` become computed keys;
- names the translator makes up never take a VBA name's place: a `catch` parameter, the state
  machine's `state`, `handler`, `handling` and `returns`, a `result` variable, a user type's
  factory (`newPoint`), a setter (`let_Total`), a `get_`/`let_`/`set_` function and a hoisted
  Static (`Tick_n`) get a number (`e2`, `state2`, `newPoint2`) when VBA code of the procedure or
  module spells them; a helper or the host object is imported under an alias (`vba_vbAdd`,
  `host as vba_host`) when a VBA name would shadow it;
- types are checked against a small type grammar, literals against the literal forms, and import
  paths are quoted; a line holding a line break is refused, and a module the printer refuses
  becomes a file that says so, with a `name` error;
- a module whose name is not a VBA identifier (a letter, then letters, digits or `_`), repeats
  another, or is the name of one of the output's own files (`host`, from `hostImport`, and
  `vba-helpers`, in any case) is not translated (a `name` error), since the name becomes a file
  name and an import;
- member names of JavaScript's own machinery (`constructor`, `__proto__`, `prototype`, `call`,
  `apply`, `bind`, `__defineGetter__`, `toString`, ...) are read, written and called only through
  `vbMember`, `vbSetMember` and `vbCall`, in every position (a read, a call statement, `Call`, a
  `With` block, an assignment, an undeclared name read from the host object), in any case on a
  host or late-bound object, spelled exactly on a member the project declares. The helpers answer
  only for a member the object or its class defines: they stop before `Object.prototype` and
  `Function.prototype` of any realm (an iframe's or a `vm` context's objects too, told by shape
  rather than identity), take such a name only from the object itself or from the prototype of a
  class written in script (never `Array.prototype`, the iterator prototypes or a native
  prototype), never return the link a class's prototype keeps to the class or an accessor
  `constructor`, read `__proto__` only as a field of the object itself, look nothing up on a
  function, and never return `Function`, `AsyncFunction`, the generator constructors, `eval`,
  `Object`, `Reflect` or the functions of `Object.prototype` and `call`/`apply`/`bind`, of this
  realm or another, wherever they find them (error 438). Among names that differ only in case the
  exact spelling is tried first, so a class's `Property Get Constructor` is found before the
  class link, and a method read without parentheses is called, as VBA does. The printer refuses
  a member of that list written bare, so a path the translator missed fails loudly instead of
  printing;
- the guard covers lookups, not the values the host chooses to give: a host object whose property,
  getter or `Proxy` returns `Function` (or an object that reaches it) hands that value to the
  macro, under any member name. Give translated code only host objects whose members return
  what VBA code may hold;
- a name that has no value (`Debug` read as one, `Debug.Foo`, a member of a module that has
  none) is reported, never written as `undefined.Foo`, and the translator never throws on
  source it cannot read: what it cannot translate becomes a diagnostic with its span.

The reverse applies the same rule to VBA: names are bracketed when VBA would read them as a
keyword (`[End]`, `[Rem]`) or they hold other characters, characters a bracket cannot hold (`]`,
line breaks) are replaced with a `name` error, a comment ending in ` _` is followed by a bare `'`
line so it cannot swallow the next statement, and a module name must be a VBA identifier. A
variable whose TypeScript name is not one the translator writes (`$$x`, `_tmp`, `class`) gets a
`name` warning, and two variables that become one VBA name in one scope (`x` and `$$x`, `Y` and
`y`) a `name` error. Two
things are written verbatim, by design: `// @vba` pragma lines and the text of `notTranslated(...)`
calls are VBA the translator kept, and the reverse writes them back as they are. Reverse only
TypeScript you would trust as VBA.

The CLI writes only plain file names directly inside `--out` (never a path, `..` or a Windows
device name such as `NUL`), refuses to write through a link already in the folder, writes each
file through a fresh temporary file renamed into place (which replaces a name and never follows
one), and shows control characters in diagnostics as `?`.

## Reverse: TypeScript to VBA

The reverse reads every TypeScript file with `@babel/parser` and writes `.bas` (standard) or
`.cls` (a file whose only declaration is a class, or that keeps a `VERSION ... CLASS` pragma)
modules in the export format, with `Attribute VB_Name`.

The subset it reads, besides the translator's own output:

- `function` declarations (exported is `Public`) with typed parameters (`Ref<T>` is ByRef, others
  ByVal, a default value makes them `Optional`, a rest parameter `ParamArray`) and return types;
- `let`/`const` with the helper type aliases, `string`, `boolean`, `number` (Double), classes,
  interfaces (user types), enums and arrays;
- `if`/`else`, `switch` (cases ending in `break` or `return`), `for (let i = a; i <= b; i++)`,
  `for ... of`, `while`, `do ... while`, `break`, `return`;
- classes with fields, a constructor (`Class_Initialize`), `get`/`set` accessors and methods;
- calls of the helpers (operators, library functions under their VBA names, `Debug.Print`,
  `Err`), template literals (`&`), `throw new Error(message)` (`Err.Raise vbObjectError + 513`).

Anything else (closures, `for ... in`, spread, destructuring, `async`, optional chaining, a class
beside other declarations in one file) is reported with its TypeScript line and column as a
`subset` error and written as a `' (not converted: ...)` comment. VBA is case-insensitive:
names that differ only in case in TypeScript collide in VBA, which the reverse does not check.

## How close the round trip comes

Over the vba-interpreter conformance corpus (243 cases, 322 program modules besides the harness),
VBA translated to TypeScript and back (`src/reverse/roundtrip.test.ts`):

| Result                                                                             | Modules |
| ---------------------------------------------------------------------------------- | ------- |
| **exact**: the same tokens and comments (keyword case, spacing, blank lines aside) | 60      |
| **equivalent**: the same program once what VBA treats alike is normalised          | 219     |
| **different**                                                                      | 43      |

Equivalent normalises `Dim a, b` against two `Dim`s, a single-line against a block `If`,
`x.Item(k)` against `x(k)`, `c!k` against `c("k")`, `Select Case` on a variable against an `If`
chain, `While ... Wend` against `Do While`, implicit `Public`, `ByRef` and `Variant`, defaults
equal to the type's initial value, and the position of `Dim` statements in a procedure
(`src/reverse/test-support/vba-compare.ts`). Most exact misses are an added `Public` or `ByVal`.
The 43 differences are listed with their reasons in `src/reverse/roundtrip-known.json`: named
arguments become positional, fixed-length strings lose their length, module-qualified names lose
their qualifier, type-declaration suffixes and `Def` statements become `As` clauses, the `Error`
statement becomes `Err.Raise`, `#f` in a file function's argument comes back as `f`,
`d.Items()(i)` comes back as `d.Items(i)`, and a few control shapes come back as their
equivalents. 54 cases carry a diagnostic (translator or reverse). Run back through the
interpreter, the round-tripped programs of 223 of 243 cases print what Excel printed.

The translated TypeScript itself, run on the helpers (`src/translate/semantic.test.ts`), matches
Excel in 102 of 243 cases; most of the rest differ only in the numeric subtype of a Variant.
`src/translate/semantic-known.json` lists each remaining case with the reason. Both lists may only
shrink.
