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
  of the helpers the project uses (tree-shaken, with `configureHelpers`), and `vba-helpers.d.ts`.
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
  become a readable state machine (`let state = 'start'; machine: for (;;) switch (state)`), with
  a diagnostic. `Resume` and `Resume Next` that must return to the statement that failed have no
  translation (the state machine does not track statements one by one): a diagnostic, and the
  code raises error 445 there. Nothing is translated silently wrong.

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

Over the vba-interpreter conformance corpus (184 cases, 228 program modules besides the harness),
VBA translated to TypeScript and back (`src/reverse/roundtrip.test.ts`):

| Result                                                                             | Modules |
| ---------------------------------------------------------------------------------- | ------- |
| **exact**: the same tokens and comments (keyword case, spacing, blank lines aside) | 25      |
| **equivalent**: the same program once what VBA treats alike is normalised          | 174     |
| **different**                                                                      | 29      |

Equivalent normalises `Dim a, b` against two `Dim`s, a single-line against a block `If`,
`x.Item(k)` against `x(k)`, `c!k` against `c("k")`, `Select Case` on a variable against an `If`
chain, `While ... Wend` against `Do While`, implicit `Public`, `ByRef` and `Variant`, defaults
equal to the type's initial value, and the position of `Dim` statements in a procedure
(`src/reverse/test-support/vba-compare.ts`). Most exact misses are an added `Public` or `ByVal`.
The 29 differences are listed with their reasons in `src/reverse/roundtrip-known.json`: named
arguments become positional, fixed-length strings lose their length, module-qualified names lose
their qualifier, type-declaration suffixes and `Def` statements become `As` clauses, the `Error`
statement becomes `Err.Raise`, and a few control shapes come back as their equivalents. 16 cases
carry a diagnostic (translator or reverse). Run back through the interpreter, the round-tripped
programs of 171 of 184 cases print what Excel printed.

The translated TypeScript itself, run on the helpers (`src/translate/semantic.test.ts`), matches
Excel in 102 of 184 cases; most of the rest differ only in the numeric subtype of a Variant.
`src/translate/semantic-known.json` lists each remaining case with the reason. Both lists may only
shrink.
