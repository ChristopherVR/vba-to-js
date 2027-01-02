---
title: Translation reference
description: The TypeScript each VBA construct becomes, what the reverse translator reads and the substitutes it writes, what does not translate and why, and how close the round trip comes.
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
the dialogs (`MsgBox`, `InputBox`). `roundNumbers: true` rounds numbers that JavaScript cannot hold instead of
raising error 6.

Options: `hostImport` (default `./host.js`, or `./vba-host.js` when the project has a module called
`Host`; an `info` diagnostic says so), `hostGlobals` (names read from the host object),
`naming: 'camelCase'` (lower-cases procedures, variables and parameters; does not translate back
to the same VBA), `overflowChecks` (check Byte, Integer and Long arithmetic, including
intermediate values, for error 6), `exactNumbers` (`'bigint'` or `'string'`: every digit of large
numbers for JavaScript, see [Exact numbers](#exact-numbers-for-javascript)), `async` (write
asynchronous code, see [Asynchronous hosts](#asynchronous-hosts)), `sourceMap` (default true: a v3
map from the TypeScript to the VBA), `constants` (`#Const` values).

By default, error-handling code checks typed addition, subtraction, multiplication
and negation. Set `overflowChecks` explicitly to enable or disable these checks throughout.

The CLI uses the standalone layout with `translate --out <dir>`. It does not silently add
a package dependency when printing to stdout; use `--import-helpers` only if that dependency is
intentional. Neither the generated helper files nor compiled `program.js` need the converter
installed. Macros that use Office objects still need a host to provide them.

### Plain LibreOffice Basic

Set `basic: true` on each plain Basic module passed to `compileProgram` or
`translateModules`. Other modules in the project keep VBA semantics. A bare assignment
such as `doc = ThisComponent` can store an object reference in an Object or Variant
variable, function result, ByRef parameter, record field or array slot. An explicit
`Let` still uses the default property. A scalar assigned to an Object raises error 424.
In generated TypeScript, an undeclared name that a procedure writes or passes to a
writable parameter uses the host object's property when it has one, and is otherwise a
variable of the procedure (`const total = basicLocal(host, 'total')`). So it is in every
module without `Option Explicit`, VBA's included. A name that is only read is a property
of the host object: `host.total`.
In VBA modules, a loop variable, a name written with a type-declaration character (`n%`) and
an assigned name that `DefInt` and the like give a type are always variables (`let i`).

Plain Basic packs `RGB(1, 2, 3)` as `&H010203`. The `Red`, `Green` and `Blue` functions
read that order. Each input channel must be in the range 0 to 255 after conversion
to Long. Explicit `VBA.RGB` and `VBA.Information.RGB` calls retain VBA's
`&H030201` result. The TypeScript output uses `Basic.RGB` for the plain call.
In a plain Basic module, `InStr` and `Replace` default to a case-insensitive search.
`InStr` returns an Integer for small positions and a Long above 32767. `Replace`
accepts a Boolean `Compare`. For `StrComp`, an explicit 0 ignores case and 1
respects case. An omitted flag follows the module's `Option Compare` setting.

Plain Basic `DateSerial` maps years 0 through 99 to 1900 through 1999.
`CDateFromIso` accepts valid Gregorian dates in `YYYYMMDD` or `YYYY-MM-DD`
form for years 0100 through 9999. `CDateToIso` returns `YYYYMMDD`.
For example, `CDateToIso(DateSerial(24, 2, 29))` returns `"19240229"`.
An explicit `VBA.DateSerial` keeps VBA's interpretation of the year.
VBA-only exports include the Basic procedures they need in the support module.

`reverseModules` restores the module's `basic: true` flag and writes
`Option VBASupport 0` and, where present, `Option Compatible`. Pass the flag along
when compiling the returned source. To export to VBA, use `{ vbaOnly: true }`.
The reverse translator then spells out `Set` for object assignments and tests unknown
Variant values with `IsObject`. The destination host must provide the document
objects used by the macro. These options do not supply a UNO runtime or register
LibreOffice data structures.

In readable TypeScript output, `CDate` preserves the difference between a statically
typed numeric operand (error 6 for overflow) and a Variant holding the same
out-of-range value (error 13). Reversing the generated code restores a VBA `CDate` call.

In readable TypeScript output, `TypeOf value Is Object` checks the value instead of
comparing `TypeName` to a string. It matches class instances, not declared records
or non-object Variants, and raises error 91 for `Nothing`. For a named type outside
the project (for example, `Collection`), the emitted call preserves the case-insensitive
type test and restores `TypeOf` on reversal. A genuine `TypeName(value) = "Collection"`
keeps its text-comparison semantics instead. For a project class, the test checks the
class and its declared implementers, including through an Object or interface variable.
An unassigned object raises error 91 instead of returning False. Regenerate older
TypeScript output to pick up these distinctions.

`Len` and `LenB` of a variable or parameter declared with a non-String scalar type
return the storage width of that declaration, not the length of its text value.
For example, `Len(n)` on a `Long` variable is 4 even if its value has five digits.
`Len` and `LenB` of a record give its declared size.
The translator uses the same [MS-VBAL Len and LenB rules](https://learn.microsoft.com/en-us/openspecs/microsoft_general_purpose_programming_languages/ms-vbal/a4d9985a-e2cb-489c-a20a-5da09d77a59e)
as the compiler for this case and preserves the operand and any explicit VBA library qualifier when converting back.
String expressions, literals, and Variant values keep their existing handling.

VBA `Friend` methods and accessors are ordinary callable TypeScript class members with a reserved
static `'@vba:friend'` field recording their VBA scope. The field has no decorator or package
dependency and survives stripping comments. Reverse translation also accepts older files with
the Friend comment marker. TypeScript itself does not enforce VBA project visibility.

For modules with an explicit module name or either option, the translator records the module
name, kind, and explicit `Option Base` and `Option Compare` values in a reserved JavaScript
directive at the top of the file. It has no
runtime dependency and ordinary TypeScript comment removal preserves it. Reverse translation
continues reading the original pragmas when present and restores missing options from the
directive. Other comment-carried information still requires preserving those comments; this
does not imply reversal of general emitted JavaScript or minified bundles.

## Comments and conditional compilation

Every comment is written once, where it was: before a statement, at the end of its line, on the
first or last line of a block (`If`, `Else`, `Case`, `For`, `Loop`, `End With`), or beside a
member of an `Enum` or `Type`. It comes back at the same place. A comment on a line that has no
TypeScript of its own, such as `Exit Sub ' done` before an error handler, moves to the nearest
line that has.

Only one branch of a `#If` block is compiled, for the constants given (`constants`, by default those
of 64-bit Office on Windows). The rest of the block stays beside it as comments, and VBA written
from the translation has every branch again:

<<< @/examples/translate-conditional.ts

<<< @/examples/translate-conditional.output.txt [output]

A `// @vba:off` line is a line of VBA that was not compiled. Neither translation reads it: after a
change to the code beside it, change it too. The lines of a block become ordinary comments, and
only the branch that is compiled is code, when they can no longer stand around what they held:

- the block holds a `Static` variable or a declaration that moves, together with other statements;
- it begins or ends between the `Exit Sub` and the label of an error handler, or around `Resume`;
- the program was translated with `constants` of its own, which the VBA text does not have;
- the TypeScript was edited so that the lines no longer give the same program.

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
The `@vba:static` directive identifies a static procedure, and a comment can mark the
original position of a nested `Static` declaration. Scalar aliases `VbaSuffix<T>` and
`VbaDefType<T>` preserve declarations such as `Dim n&` and `DefInt I-N` followed by `Dim n`.
If the `Def` line is removed or edited, reverse translation writes an explicit `As` clause
whenever the current default would change the declared type.

A type of a library keeps its library: `As DAO.Recordset` is an alias
`type DAO_Recordset = VbObject<'DAO.Recordset'>`, and an enumeration of a library is a number
(`type VbMsgBoxResult = Long`). `New ADODB.Connection` is `newObject('ADODB.Connection')`, which the
host answers as it does `CreateObject`. All of them come back as they were written.

A declaration such as `Dim code As String * 4` starts with four NUL characters.
The width can also be the simple name of a declared constant. For example,
`Private Const CodeSize As Long = Sizes.BaseSize + 1` followed by
`Dim code As String * CodeSize` emits `fixedString(CodeSize)`. The type alias
keeps the width name for the return to VBA. The width is converted to Long
and must be between 1 and 65,526.
`asFixedString(value, 4)` converts to text, pads short values with spaces and truncates
long ones. The declared width follows ByRef writes, array elements and nested record fields.
A type alias retains the width when converting back to VBA, even after removing comments.
`LSet a = b` between records of fixed-length strings copies the characters in declaration
order, including nested fields. It pads a short source with spaces and cuts a long source
to the target's size. Between other records the call also passes both layouts, and copies the
bytes. A record that holds references (a variable-length String, a Variant, an object or a dynamic
array) is reported and raises error 445.

A store converts as VBA does: `asLong(x)`, `asString(x)`, ... where the value may change. A Let
of an object (`x = obj` without `Set`, into a variable, an array element, a property or a
function's result) reads its default member, once, through `asVariant(obj, 'Value')`: error 91
for Nothing, 438 for an object without one and 450 for one whose default member needs arguments
(a Collection's `Item`), as Excel raises. The way back drops these
conversions. Project classes retain their declared default getters and setters in static
metadata, so `Object` and Variant references can use the same members. A native host object
uses `_Default`, `Value` or `Item`. A Let from a Variant holding an object also reads its
default member once. A class Property Let taking a Variant receives the actual object.
A store through an `Object` or a Variant follows the same rules: the class names in reserved
static fields what each member is stored as (`'@vba:stored'`) and the numeric type each one gives
(`'@vba:results'`), so `o.Count = "7"` stores a Long, and `o.Item = obj` reads the default member
unless the member is a Property Let that takes a Variant or an object.
A setter that is a `Property Set` of a Variant, or a `Property Let` of an object, says so in a
`'@vba:setter:set'` or `'@vba:setter:let'` directive, and comes back as it was.
An implicit Let into an existing object in a typed array or a public class field writes through
the object's default property (using the same rule as an object variable). When the target's class defines a
parameterless default property with a Let setter, the translator uses its declared name rather
than guessing `Value` or `_Default`. The reverse translator restores the implicit Let. An
explicit Set still replaces the reference held in the array slot.
A `Set` from one Variant to another emits `setReference(value)`. The helper returns the same
reference, and the reverse translator restores `Set` even when comments are stripped.

When a number enters a Variant, `asNumericVariant` preserves a VBA subtype that a plain
JavaScript number would lose. Variant arithmetic uses the runtime's operators, including
typed overflow checks when both operands have declared types. Variant arrays and collections
also keep numeric subtypes. A public standard-module function returning a Variant exposes
a native number to JavaScript callers. Known host calls also receive native numbers.

Mixed String/number comparisons keep the binder's declared-operand rule: a typed operand
can trigger VBA coercion (and error 13 for an invalid string), while two Variants retain
VBA's type ordering. A statically known Single/Double pair compares at Single precision.

Typed Double arithmetic retains extended intermediate precision across connected
`+`, `-`, `*` and `/` operations. For example, with `a = 9007199254740992#`,
`a + 1# - a` yields 1. Storing `a + 1#` in a Double first yields 0 after subtraction.
Variant arithmetic and ordinary function calls also form rounding boundaries. Bare
`Abs`, `Int` and `Fix` can operate on the intermediate value. A qualified `VBA.Int`
receives a rounded argument. The translator emits `extendedDouble` operations inside
`finishDouble` and uses `foldedDouble` for literal formulas where JavaScript would
round differently. The formulas remain editable and translate back to VBA operators.

Typed `Currency` operands keep their scaled integer when widened for division or
multiplication by a `Double` or `Single`. A direct Currency store, typed parameter
or bare `CCur` can round an arithmetic result at four decimal places in one step.
For example, `CCur(1# / 20000#)` yields zero. Inserting `CDbl` around the division
rounds to Double first and gives `0.0001`. Explicit `VBA.CCur` and `VBA.CDbl`
retain the library's separate rounding step on the way back to VBA.

These rules also apply to `Select Case` comparisons. A `Case lower To upper` always evaluates both
comparisons in order; later alternatives are still skipped once a case matches.

Unqualified `Array()` uses the module's `Option Base`, while `VBA.Array()` always starts at zero.
`ReDim Preserve` keeps values in storage order. A Variant-held array can also change the
last dimension's lower bound as in Excel; a declared array, including `Variant()`, cannot.
An indexed Let into a value element of a statically typed array evaluates and coerces its
value before its subscripts. A Variant-held array keeps its subscript-first order.
Reading an array through a Variant requires one subscript per dimension in a single index
list. A nested array element can then be indexed with a separate list, as in `v(i)(j)`.

For byte-string operations such as `ChrB` and `MidB`, the helpers retain an odd final
byte in a wrapper. Projects using those functions use VBA concatenation and comparison
helpers so a JavaScript template or equality check cannot discard that byte.

## Procedures and classes

- `Sub` and `Function` are functions with typed parameters; `Public` members are exported.
  `Optional` parameters take their default (`by: Long = 1`); an omitted Variant without a default
  stays distinct from a supplied `Empty`, including when it is passed on. `ParamArray` is a rest
  parameter; an omitted slot stays distinct from an `Empty` element. A procedure that writes to its
  ParamArray changes the caller's variables, as in VBA: the call passes them as `lateRef(x)` and
  the procedure starts with `items = paramArray(items)`. So does one that uses the ParamArray as a
  whole, for example `kept = items`, which needs a VBA array.
  Passing an array to a ByVal Variant parameter copies the array. Objects passed ByVal retain
  their identity. A ByRef Variant whose elements are written uses a reference cell even if
  the whole variable is never reassigned, so round-tripping still updates the original array.
  A single element of a Variant-held VBA array can also be passed ByRef; a late-bound
  object default member still passes its value in a temporary.
  Calls passing an array element as a writable reference lock its array until the call
  returns or raises an error. Resizing a locked array raises error 10.
  An array walked by a `For Each` stays locked when a jump or an error leaves the loop, until the loop
  runs again or the procedure ends.
  An expression given to a ByRef parameter is converted to its declared type first
  (`Q(ref(asLong('abc')))` raises error 13), and an object is checked against the class of the
  parameter (`asObject(o, Score)`). A variable of another type that a late-bound call passes ByRef
  (`typedRef`), or an element of the array a Variant holds (`convertedRef(refIndex(v, 0), 'Long')`),
  gives the parameter a variable of the parameter's type. It keeps its own type, and takes the
  value once the call returns, not while it runs and not when it fails.
  An explicitly parenthesized ByRef argument uses a temporary copy and keeps its parentheses
  when translated back to VBA.
  Statically matched named arguments use `boundArgs` to retain source order and evaluate
  expressions once in parameter order, as the interpreter does. This preserves omitted
  slots and writable references. Calls with a ParamArray tail or a special positional
  layout can still return as positional calls.
  A function's result is `result` (returned at the end), or a direct `return` when the body
  allows it.
- A class module is a class: fields, `Property Get/Let/Set` as `get`/`set` accessors (methods
  `get_X`, `let_X`, `set_X` when they take arguments), `Class_Initialize` as the constructor.
  Projects with a `Class_Terminate` count references wherever VBA does: locals, module and
  `Static` variables, instance fields, the fields of a user-defined type (`countedRecord(...)` in
  its factory), arrays, also those `Array` or `ReDim` give to a Variant, Collections,
  Dictionaries, ByRef cells, a ParamArray and results. An array or a record holds its objects for as
  long as something holds the array or record, so copies and arrays in arrays count too.
  `Class_Terminate` then runs at the end of the statement that drops the last one, as in the
  interpreter; after an error that a handler or `On Error Resume Next` takes, before the next
  statement runs. What a failed call was given goes before `Err` is set, so a `Class_Terminate` with
  an `On Error` of its own does not clear it: `failObjects(e, item)` names the ByRef parameters. The caller keeps a function result through the
  statement that uses it, and a `For Each` keeps its collection and items (`withSubject`). Exiting a `With` block by a jump retains its subject
  until the block is entered again or the procedure exits.
  Where a later part of a statement runs code that could drop what an earlier part gave, as in
  `Take list(0), Clear()`, the earlier one is written `heldOperand(list[0])` and lives until the
  statement ends. A variable that only the procedure itself can change needs none.
  Reading the default member of an object runs code too, so the same holds before one. An error that
  leaves `Class_Terminate` still releases the fields of the object.
  A class with `VB_PredeclaredId` has a lazy default instance per session.
  `Implements IShape` becomes `implements IShape`. A receiver typed as `IShape`
  can use `Area` without exposing that member to late-bound callers on the class, unless
  the program hands an `IShape` over as an `Object` or a Variant (`shapes.Add s`): then
  `v.Area` runs it, as in Excel, when the class has no public `Area` of its own.
  When two interfaces or an interface and a class declare the same member,
  the translator qualifies the conflicting names, for example `ILeft$Label`
  and `IRight$Label`. Both references still point to the same object. Reverse
  translation restores the original interface declarations and private implementations.
  A class names the classes that late-bound code may give its members and parameters
  (`static readonly '@vba:classes' = () => ({ owner: [Person] })`), so `Set x.Owner = New Dog`, `x` an
  `Object`, raises error 13. A variable of a class given to a ByRef `As Object` parameter is passed as
  `typedRef(cell, 'Object', Person)`, and an array of a class that goes into a Variant as
  `copyArray(list, Person)`, for the same check.
  If one implementation writes a ByRef parameter, the interface and all its
  implementations use a `Ref` at that position. Both positional and named arguments
  can share the caller's cell. A typed interface evaluates arguments in declaration
  order, using the parameter names on the interface. A late-bound `Object` evaluates
  arguments in source order and then matches names on the selected class method.
  `lateRef` keeps writable storage available for a project method while a host receives
  only values. `passedOn(v)` keeps an Optional parameter that was not given missing
  in the procedure called. Translating back restores argument names and explicit parentheses.
  Events are `VbEvent` fields (`Changed.raise(v)`).
  `WithEvents` fields are hooked with `hookEvents` where the class sets them. For a `Public` one,
  which other modules can set, and one that nothing sets, the class calls
  `watchEvents(this, 'Source')`: a store from anywhere then connects the handlers. Both come back
  as `WithEvents`.
- The module of a sheet or a workbook (`kind: 'document'`; the command line knows the files that
  Office exports) is a file of functions, and `Me` its host object. The handlers the application
  calls (`Worksheet_Change`) are Private in VBA; `export { Worksheet_Change };` at the end lets a host
  import them, and they come back Private. Its marker says `document`, so it comes back as a `.cls` file
  with the header Office exports and with `Me`. A `WithEvents` variable has the type `WithEvents<T>`
  there, and its handlers are found through an object with the module's functions.
- What Excel evaluates in brackets (`[A1]`, `[SUM(A1:A3)]`, `ws.[Rate]`) is a member of the host object
  by that text: `host['A1']`, `ws['Rate']`. The index form brings the brackets back, which VBA needs.
- A handler that an application calls by name (`Workbook_BeforeClose`) must pass each parameter as
  the event declares it. One that VBA declares ByRef and the procedure never writes has the type
  `ByRef<T>`, which is `T`, and comes back as `ByRef`.
- A class member with `VB_UserMemId = -4` provides the enumerator for `For Each`.
  For example, a class can return a Collection's `[_NewEnum]` for each new loop.
- `Dim score As New Score` in a procedure or standard module becomes a reference cell from
  `autoNew(() => new Score())`. The first read creates the instance. A `Set` can supply a
  reference without running the constructor, and `Set score = Nothing` resets the cell.
  A dimensioned `As New` array uses `newObjectArray`, with an independent lazy instance per
  element. The reverse translator restores the declaration, including the bounds.
  A `Static` local is the same kind of cell, hoisted. A class field `Public Cell As New Score` is a
  private cell with a `get Cell()` and `set Cell(value)` over it, so callers see a plain property.
  A record's `As New` fields are set up by `autoFields`.
- A `Property Let` with a ParamArray takes the assigned value as the last item of the rest
  parameter (`let_P(k, ...items)` starts with `let v = items.pop()`), as JavaScript allows no
  parameter after one.
- The project's name qualifies its modules and classes (`VBAProject.Module1.Total`).
- Ordinary module variables another module writes get a setter (`let_Total(v)`), since ES module bindings
  are read-only for importers. A writable ByRef argument uses `refTo(() => Total, let_Total)`
  so aliases see each write immediately. `ReDim`, `Mid`, `LSet`, `RSet` and the counter of a loop
  write such a variable through `refTo(() => Total, let_Total).value`.

## Statements

- `If`, `Select Case` (a `switch` when every test is a constant, else an `if` chain on a `const
  selected`), `For` (a `for` with the bounds held in constants when they are not plain),
  `For Each` (`for ... of`, through `each()` for arrays or late-bound values), `Do`/`While` loops,
  `Exit For`/`Exit Do` (`break`), `Exit Sub`/`Exit Function` (`return`).
- `With x` is a block with a local constant (`const range = host.Range('B1')`), which keeps the
  object when a procedure that the block calls sets the variable to another one. Where a `With`
  block or `VarPtr` refers to a record, assigning the record fills its fields in place.
- `Len(v)` and the other functions of the library that give Null for a
  Null Variant are native numbers in comparisons that are false for a Null, as in VBA. Anywhere
  else they stay Variants (`asLong(Len(v))` raises error 94 for Null).
- Host objects named in `hostGlobals` (`Application`, `Range`, `ActiveDocument`, ...) and names
  the project does not declare are read from `host`, imported from the module you supply.
- `Set` checks the class of the object against the declared type of its target: a wrong class is
  error 13. `Debug.Assert` evaluates its condition and never stops the program.
- `Date = d`, `Time = t` and `Calendar = c` are `SetDate(d)`, `SetTime(t)` and `SetCalendar(c)`. They
  move the session's clock, never the machine's.
- `Debug.Print x;` keeps the line open for the next `Debug.Print`. A line still open when the
  program returns reaches the sink in the next microtask.
- `ReDim`, `ReDim Preserve`, `Erase`, `Mid$ =`, `LSet`/`RSet`, `Debug.Print`, `RaiseEvent` have
  helpers of the same meaning. Comments and blank lines are kept where they were.

`For Each` over an unallocated VBA array raises error 92. For a simple loop
variable under inline `On Error Resume Next`, the translated loop enters
its body once, keeps the previous value of that variable, and leaves
`Err.Number` available. Allocated arrays, including empty ones, retain their
normal enumeration behavior, and resizing one inside its loop raises error 10.
When a loop has gone through every element, VBA leaves its variable Empty, or Nothing for one
declared as an object. Where something can read the variable afterwards, the loop is written
`for (v of eachOf(items, () => (v = undefined)))`. A variable declared as an object also takes a check
of each element there when the procedure handles errors. In any other procedure an object of another
class is not refused.

A `For` bound that is a Variant goes through `loopBound`, which gives the number of a String or
Empty and raises error 94 for Null. Where the type of the counter or the order of errors depends on
all three, the header is `const bounds = forBounds(first, last, step)`, which converts the start, the
end and the step in turn, as VBA does.

VBA evaluates the right side of an assignment before the indexes of its target, JavaScript the other
way round. Where that can show, the store is written
`vbStoreProperty(Make(), (nextValue) => (list[Next()] = nextValue))`.

VBA also runs the calls among the arguments of a call before it reads the variables beside them, and
some of them before the statement starts. Where that can show, they stand in front:
`Take n, Bump()` is `vbFirst(Bump(), (bump) => Take(n, bump))` when `Bump` changes `n`. Nothing is
written where the order makes no difference.

Parentheses around an object pass its value, not the object, as in Excel: `Show (item)` is
`Show(copyArgument(asVariant(item)))`, which reads the default member and raises error 438 without one.

## In-memory scripting objects

Translated code uses the runtime's `Scripting.Dictionary` and `VBScript.RegExp` implementations
through `CreateObject`, also for early-bound declarations (`As New Scripting.Dictionary`). The
library's constants are members of `Scripting` (`Scripting.ForReading`). Dictionary keys, indexed `Let` and `Set`, `For Each`, and regular expression
matches and submatches follow the same object model as compiled code. Named arguments on these
objects and on `Collection.Add` retain their names and evaluation order on the way back to VBA.
The numeric Variant limitations below also apply to dictionary entries.

## Errors and jumps

- A conventional `On Error GoTo Handler` block becomes a `try`/`catch`. If the handler always
  finishes with `Resume Next`, a local callback handles each fault and lets a loop continue
  with the next statement of the same iteration.
  `On Error GoTo` clears `Err`. That is written (`Err.Clear(); // @vba On Error GoTo Failed`) where
  a caller or an earlier statement can have left an error in it.
- Inline `On Error Resume Next` wraps individual statements, including file operations.
  A `For Each` whose collection cannot be evaluated is skipped (`Err.resumeItems`).
  A failed `If`, Case test or pre-test loop condition enters its body (`Err.resumeTest`), and a
  failed test after `Loop` ends the loop. A failed `For` header enters the body once. A `With`
  block whose object fails is entered without one (`Err.resumeSubject`), so its members raise error 91. A failed `Select Case` subject continues after the selection.
- Other jumps use a labelled switch loop. An error frame records the failed statement and
  its successor for `Resume` and `Resume Next`. A failed call resumes in its caller.
  `Erl` records the handling procedure's most recent numbered line at the fault.
  Resuming clears `Err` and `Erl`. An error inside an active handler propagates to its caller
  until a resume or `On Error GoTo -1` releases that handler. Error transfers in the switch
  loop are bounded by the session's `maxIterations`. The switch loop limits nested
  `GoSub` calls to `maxCallDepth` and raises error 28 on overflow. Structured
  subroutines still use the JavaScript call stack.
- A procedure that can resume inside `If`, `Select Case`, `For`, `Do` or `While`
  gets separate states for conditions, loop steps and statements. `Resume` retries
  just the failed statement, keeping the saved selector, counter bounds and step.
  `Resume Next` after a failed selector skips the selection, while a failed Case
  test enters that clause. Jumps across these blocks and nested `GoSub` calls
  retain their destinations and return addresses.
- In a resumable switch loop, `For Each` keeps its current position through
  handler jumps and locks a managed array until the cursor closes. Re-entering
  the header, leaving via `Exit For` or returning from the procedure releases it.
  A `With` block keeps its original object or a reference to the record's storage,
  so resuming in the body does not repeat the subject expression.

## Form modules

A form module (`kind: 'form'`, or a `.frm` file on the command line) is a class that extends
`VbForm`. The form's name is its default instance, `defaultForm(Dialog)`, created on first use and
again after `Unload`. The constructor declares the variables, then runs `UserForm_Initialize`;
`Unload` runs `UserForm_QueryClose` (`Cancel` keeps the form), closes the form and runs
`UserForm_Terminate`. A member the module does not declare (`Show`, `Caption`, a control), and an
undeclared name in its code other than those in `hostGlobals`, belong to the object the host gives
for the form:

<<< @/examples/translate-form.ts

<<< @/examples/translate-form.output.txt [output]

`raise('Click')` runs `UserForm_Click` and `raise('OK_Click')` the handler of the control `OK`; it
returns the arguments as the handler left them. Without such an object a form runs as code, and
the members it would give raise error 438. `Name = "x"` on a control stores through its default
member (`Value`). `Show` is an ordinary synchronous call that returns when the host's method
does: a dialog that waits for a person needs `async: true`
([asynchronous forms](#asynchronous-forms)) or the compiled back end. `UserForms` lists the loaded
forms (`loadedForms({ Dialog })`): `Count`, `Item`, `Add` by name and `For Each`. The layout of the form (the designer header and the `.frx` file) is not translated; the module comes
back as a form module with its code.

## Addresses and the null string

`VarPtr(x)` takes a reference to the storage, and `AddressOf P` the function; both give opaque
numbers from the session (`LongPtr`), equal for the same variable, element, field or procedure. In a
project that uses `VarPtr`, module variables are referenced by name and a record assigned as a whole
keeps its address.

`StrPtr(answer) = 0` tells a cancelled `InputBox` from an empty answer. A String variable whose
`StrPtr` is taken, and those it gets its text from, are `NullableString` (`string | null`): null is
`vbNullString`, an unassigned variable or a cancelled `InputBoxText(...)`, and every other read is
`answer ?? ''`. This covers procedures and properties of the project, those of classes included,
record fields and the public fields of a class. An array of Strings and a Variant hold the null
string without a type of their own: `nullText(items, 1)` asks for it and `nullVariant(text)` keeps
it in a Variant. A
text that reaches such a variable from anywhere else that may have held the null string (see
[Addresses](#what-does-not-translate-and-why)) is reported. All other strings stay plain.

## Working with files

Synchronous translations need a file system in memory. Grant them a fresh one
by calling `configureHelpers({ platform: browserPlatform({ files: new MemoryFileSystem() }) })`
before the first call. Import all three names from the same helpers module.
Each session owns a file table. Choose a separate file system for each independent job.
File statements raise 445 without this grant.

`VbaFiles` supports Open, Close, Print, Write, Input, Line Input, Seek, Width
and Name. Get and Put use the same binary and random record formats as the
compiler for scalars, declared arrays and nested records, including arrays of
records. Record declarations supply the field order and widths used by Len,
LenB, Get and Put. Dynamic arrays carry their bounds in Random files and as
record fields. A top-level array in Binary mode stores just the elements, so
establish the bounds before Get. Get populates fixed arrays in place.
A Variant keeps its type in the file, `CDec` values and arrays included. VBA itself cannot write
an object to a file.

Lock and Unlock check the file number and the range. A session owns the files it
opens, so nothing else is locked out.

`Input` and `Input$` count characters in the session code page. `InputB` and
`InputB$` read raw bytes from the same file position. Assign their result to a
dynamic `Byte()` for indexing, including a final unpaired byte, or use
`StrConv(data, vbUnicode, localeId)` to decode it. Assigning a String directly
to a dynamic byte array copies the String's bytes in UTF-16LE order.

The in-memory platform also supports synchronous `Scripting.FileSystemObject` calls.
An asynchronous file system needs `async: true` (see [Asynchronous hosts](#asynchronous-hosts)).
Keep untrusted source in the
sandboxed executor. A memory file system alone cannot isolate JavaScript.

## Asynchronous hosts

In synchronous code `DoEvents` returns 0 at once, since nothing else can run until the program ends.

Translated procedures are synchronous unless you set `async: true` (`--async` on the command
line). Then the members of the host, its default members and enumerables, `MsgBox` and `InputBox`,
and the file system may answer with Promises:

<<< @/examples/translate-async.ts

<<< @/examples/translate-async.output.txt [output]

A procedure is `async` only if it can reach the host, a waiting library function, a member or a
default member known only at run time, or another `async` procedure. `Twice` above stays an
ordinary function. Each `await` stands where VBA evaluates the value, so the order of evaluation,
`On Error` and `Err` work as in synchronous code; a rejected Promise is the error a throw would be.

- `XAsync` is the awaited form of the helper `X` (`MsgBoxAsync`, `VbaFilesAsync`, `vbCallAsync`).
  `readValue(x)` reads the default member of an object (`readOperand(x)` for an operator on a Variant), `readValues(a, b)` those of several, and
  `readItems(list)` those of the objects in an array (for `Join` and `Filter`).
- A variable, an element or a field declared `As New` whose `Class_Initialize` waits is initialized
  where it is first read (`await ready(row.Owner)`), and before the call when it is given to a ByRef
  parameter.
- A property whose procedure waits is written as methods (`get_Text()`, `let_Text(value)`), as an
  accessor cannot be `async`. A class whose `Class_Initialize` waits has it as a method, and
  `vbNew(Score)` creates the object and awaits it.
- `vbAssign(object, 'Value', x)` stores into a member of the host. A host whose write must be
  awaited defines the method `let_Value(x)` (`set_Value(x)` for `Set`); otherwise the property is
  assigned.
- `for await` loops over what the host enumerates, an `AsyncIterable` included.
- Handlers of a VBA event are awaited one after the other. `Class_Terminate` is awaited too. A host
  that raises events of its own uses `VbEventAsync`, as `VbEvent` does not wait for the handlers.
- A waiting procedure that can call itself counts its calls (`enterCall`), so an endless recursion
  still raises error 28.

### Asynchronous forms

With `async: true`, `createUserForm` and `unloadUserForm` may answer with Promises, and `Show` may
return one that settles when the person closes the form:

<<< @/examples/translate-async-form.ts

<<< @/examples/translate-async-form.output.txt [output]

A constructor cannot wait, so a form is made with `await vbNew(Dialog, LoadAsync)`, which gives it
its object and runs `UserForm_Initialize`; `defaultFormAsync(Dialog)` does so for the default
instance. If a handler waits, `raise` returns a Promise of the arguments: await it before reading
`Cancel`. A call of the form's object (`Dialog.Show`) ends only after the handlers it started, also
when the host does not await them, and an error in one stops the program at that call.
`UserForm_QueryClose`, `UserForm_Deactivate` and `UserForm_Terminate` are awaited as well.

### Limits

All of this translates back to VBA that does the same.

- `Err`, open files and the object records belong to the session, not to a call: await one macro
  before you start another.
- Whether a Variant can hold an object is worked out from the project's own code. A synchronous
  procedure that JavaScript calls directly with an object whose default member returns a Promise
  cannot read it.
- An object used as the index or key of a Collection (`items.Remove cell`) has its default member read
  without waiting: error 438 when that member waits. Read it into a variable first.
- JavaScript that writes `new Dialog()` itself gets a form that is not loaded: use
  `vbNew(Dialog, LoadAsync)`.

## Exact numbers for JavaScript

A JavaScript number holds 15 to 17 significant digits; a `LongLong`, a `Currency` and a `Decimal`
hold more. With `exactNumbers`, each module also exports `exact`, and each instance of a class has
a property `exact`, with the public members that take or give such a number or a Variant:

<<< @/examples/exact-numbers.ts

<<< @/examples/exact-numbers.output.txt [output]

- `'bigint'` gives a `LongLong` as a BigInt. A `Currency` or a `Decimal` has decimals, so it is
  decimal text in both forms. `'string'` gives all three as text. Text always has a point as the
  decimal symbol, whatever the regional settings.
- The type decides, not the size: a `LongLong` function returns `5n`, never `5`. A Variant gives
  the form of the number it holds, and an array becomes a JavaScript array of such values, from
  its lower bound up. A record with such a field is copied, its fields and arrays in exact form;
  its members are declared as Variant.
- Where the VBA type is known, a member accepts a BigInt, a number or decimal text. Other text
  raises error 13 and a number out of range error 6. In a Variant, a BigInt is a `LongLong` and
  text stays a String. A ByRef parameter takes `{ value }` and writes the exact form back. An
  array parameter takes a JavaScript array of such values and writes changed elements back in
  exact form; `ReDim` of an array that JavaScript made raises error 13, as without the option.
- Methods, arguments and properties of host objects receive the exact form too, late-bound ones and
  the object behind a form included, so the host must accept it.
- With `async: true`, a member of `exact` whose procedure waits returns a Promise, and a property
  whose procedure waits is `exact.get_Total()` and `exact.let_Total(value)`, as on the class.

The members of `exact` raise VBA's errors only: a use of Nothing is error 91, never a `TypeError`.

The form belongs to the helpers module: projects that share one `vba-to-js/helpers` must use the
same setting, while the standalone layout gives each its own. A late-bound call would otherwise have
to say which form its project uses. The ordinary exports still give numbers, and
raise error 6 for one that does not fit, since translated modules use them. A class that others
implement as an interface has no `exact`. The reverse translator leaves these members out.

## What does not translate, and why

Each of these gets a diagnostic at its VBA span; the output raises error 445 where it cannot run.

- **Numeric precision and JavaScript callers.** Translated code keeps large `Currency` and `LongLong` values
  and `CDec` results in tagged storage. A function result or a host argument that a JavaScript number holds
  exactly is a plain number; any other raises error 6 instead of losing digits. Only the decimal places
  of a `Decimal` past the precision of a Double are rounded (`CDec(1) / 3`), as Office does when it stores one
  in a Double. Translate with `exactNumbers` and use the `exact` members
  ([Exact numbers](#exact-numbers-for-javascript)), return `CStr(value)`, or accept rounding with
  `configureHelpers({ roundNumbers: true })`. Direct reads of exported variables, fields and arrays, and class
  members, can give a tagged value although the TypeScript alias is `number`: `String(value)` gives every
  digit, and arithmetic, comparison and JSON raise error 6 when digits would be lost.
- **Object lifetimes**. Objects that refer to each other in a cycle are never terminated, because
  VBA counts references and does not collect cycles: break the cycle with `Set x = Nothing`, as in
  VBA. A reference given to JavaScript (a host member, a property of a host object, the result of a
  function JavaScript called, an array or a record with objects in it too) is out of the count, so
  its object is not terminated either. A project without a `Class_Terminate` counts nothing, so an
  object with `WithEvents` variables goes on handling events after its last reference, until the
  variable is set to another object or to Nothing: turning the count on for such projects would add
  its calls to every procedure. Generated code writes `tested(...)` around a condition that
  can drop an object, which terminates before the body runs.
  Terminations of one statement can come in another order than in Office when it drops several objects:
  Office lets go of what an inner call was given before what the outer call was, also when the inner call
  fails.
- **A ByRef parameter that its procedure never writes** is an ordinary JavaScript parameter, unless
  the procedure reads it after something it runs has set the caller's variable by name.
- **When arguments are read and converted.** Each argument is converted where it is written. Where the
  procedure handles errors and a conversion can fail, later arguments that have effects run first, as in
  Office. When two arguments do not convert, Office reports the last one and translated code the first. A variable given to a
  late-bound ByVal parameter has its value taken there too, also when a later argument changes it, and
  an `As New` field or element given to a ParamArray gets its object then. The
  alternative is a function around each argument.
- **Missing members.** In a project without a class module, a member that a host object in a Variant does
  not have reads as undefined instead of raising error 438.
- **Late-bound calls**. Project class methods can update a scalar, a declared array
  element or an entire array passed by name or position. An explicit `(items)`
  passes a copy. Generic native JavaScript objects still lack VBA parameter names
  and writable ByRef slots. Calls through a host require its own member contract. A named argument
  to a host object is given as `namedArg('What', value)`, for the host to match with its parameters.
- **`LSet` between records that hold references** (see above).
- **Addresses.** Nothing can read or write through the numbers `VarPtr`, `StrPtr`, `ObjPtr` and
  `AddressOf` give. `VarPtr` of a value that is no variable, element or field is reported. The null
  string is kept apart from `""` in variables, parameters, array elements, fields, function results and
  late-bound members, and never comes from an item of a Collection or a Dictionary, or `IIf`, as in Office.
  A default member or a member of an interface does not keep it apart, which is reported.
- **A form's layout** and the other host options of a compiled program (`lazyUserForms`, document
  events): use the compiled back end. Synchronous code raises error 445 for a form object that
  `createUserForm` gives as a Promise: translate with `async: true`.
- **Errors that reach JavaScript.** Fields are read without a check, so an untrapped use of a member
  of Nothing can leave a translated procedure as JavaScript's `TypeError`. Error handlers in VBA see
  error 91, and so does JavaScript when the procedure counts references or is called through `exact`
  (see [Exact numbers](#exact-numbers-for-javascript)). In any other case a check would be needed
  around every procedure or member; JavaScript can ask `trappedError(e)` for the VBA error. An `End`
  statement leaves as a `VbaAbort` whose reason is `'end'`.
- **A negative zero** (`-d` when `d` is 0) prints as `0` where VBA prints `-0`: JavaScript's whole
  numbers have one too, which must not show.
- **Integer overflow** in native arithmetic without `overflowChecks`. A whole number beside an
  object's value follows the declared type of the default member, as in Office.

The output type-checks (TypeScript 7) with `strict`, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `isolatedModules`, `noImplicitOverride`,
`noImplicitReturns` and `noFallthroughCasesInSwitch`; `src/translate/strict.test.ts` checks every
test program so. `noUnusedLocals`, `erasableSyntaxOnly` and `noPropertyAccessFromIndexSignature` are
not aimed at: VBA code declares names it does not use, and an `Enum` is a TypeScript `enum`. A record
type is imported with `type`, an array parameter has as many dimensions as it is used with, an
element that is read has a `!`, and a number that is no member of an `Enum` is written `5 as Color`.
A comparison with what a call may have changed says the declared type (`src/ts/narrowing.ts`).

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

A standard-module variable or constant can share a VBA name with a local, parameter or
procedure constant. The forward translation generates a distinct local name (for example,
`totalLocal`) so explicitly qualified module access still reads or writes the global.
The function directive `'@vba:shadow:totalLocal:total'` links the local alias to the module
binding. Reverse translation restores the local name and qualifies the module binding.
It ignores stale hints when a name disappears or another declaration would conflict.
Explicit references to another module's constants, variables and procedures use a namespace
import such as `import * as Limits from './Limits.js'` when the namespace name is available.
An unqualified reference in the same file can use a named import from the same module.
For explicit references to a standard module's own variables and procedures, a local
object exposes just those members. It uses live getters and setters for variables and
the procedure declarations for calls. The object is omitted when its name would clash.
Reverse translation only removes accessors that still forward to their original bindings.

The reverse reads every TypeScript file with `@babel/parser` and writes `.bas` (standard) or
`.cls` (a file whose only declaration is a class, or that keeps a `VERSION ... CLASS` pragma) and
`.frm` (a class that extends `VbForm`, without its designer header) modules in the export format, with `Attribute VB_Name`.

It reads two dialects. A file with VBA metadata, a `// @vba` pragma, or helper imports is the
translator's own: its types are the helpers' VBA types and it comes back as the VBA it came from.
Any other file is plain TypeScript, read with TypeScript's semantics: `number` is a Double, an
array is a Variant holding a VBA array, an object literal is a Dictionary. Such a file can share
its declarations in any way: `export` before them, `export { a, b as c }`, `export default`, or from
another file (`export * from './shapes'`). In VBA each is Public under its own name, and what
imports it under another name uses that one. A file whose name VBA has no module for gets another
(`user-service.ts` is `userService`, `Circle.ts` is `CircleModule`), with a message.

Plain TypeScript named imports such as `import { rate } from './Config'` are written as
`Config.rate`, with or without an import alias. VBA ignores case, so the qualifier keeps a local
like `RATE` from capturing the imported reference, even if the local is declared later. A
TypeScript local spelled exactly `rate` still shadows the imported `rate` within its own scope.
The same rule applies to namespace imports: if `settings` is an in-scope local,
`settings.rate` reads the local object, not the imported module.

What has a VBA form is written directly:

- `function` declarations (exported is `Public`) with typed parameters (`Ref<T>` is ByRef, others
  ByVal, a default value makes them `Optional`, a rest parameter `ParamArray`) and return types;
- `let`/`const` with the helper type aliases, `string`, `boolean`, `number` (Double), classes,
  interfaces (user types), enums and arrays;
- `if`/`else`, `switch` (cases ending in `break` or `return`), `for (let i = a; i <= b; i++)`,
  `for ... of` over an array or collection, `while`, `do ... while`, `break`, `return`;
- classes with fields, a constructor (`Class_Initialize`), `get`/`set` accessors (`Property
  Get/Let/Set`) and methods; `x instanceof C` is `TypeOf x Is C`;
- calls of the helpers (operators, library functions under their VBA names, `Debug.Print`,
  `Err`), template literals (`&`), `throw new Error(message)` (`Err.Raise vbObjectError + 513`).

A construct VBA has no form for, but which VBA can do the same job in another shape, is written
as that substitute and reported as a `substitute` warning at its TypeScript line and column; the
message names any difference in behaviour. Each substitute is checked by running the VBA in
vba-interpreter and comparing what it prints with what the TypeScript prints
(`src/reverse/substitutes.test.ts`, one program per family in `src/reverse/__substitutes__`).
Helpers a substitute needs are written to a `TsSupport` module beside the program, and only the
procedures it uses.

Operands are evaluated in TypeScript's order. When a later operand changes what an earlier one reads
(`console.log(i, i++)`, `xs.join() + xs.push(1)`), or both have effects and VBA would run them in another order,
the earlier one is kept in a temporary first (`kept = i`). Operands that nothing changes are written in place.

In arithmetic and comparisons Excel reads a member of a typed object on the right before it runs a call on the left,
so the left side is kept in a temporary first. `&` and late-bound members keep their order.

VBA passes arrays ByRef. A parameter that is given another array is kept in a variable of the function, so the caller
keeps its own. While it may still be the caller's, a flag decides whether a change is stored back. What cannot be
told apart is an error.

<!-- #region substitutes -->

| TypeScript                                                                                                                                                          | VBA                                                                                                                                                                                                                                                                                        | Difference                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `for (k in o)` over an object or Map                                                                                                                                | `For Each k In o.Keys`                                                                                                                                                                                                                                                                     | none                                                                                                      |
| `for (k in xs)` over an array or string                                                                                                                             | `For i = LBound To UBound`, `k` the index as text                                                                                                                                                                                                                                          | none                                                                                                      |
| `for (k in o)` over a class instance                                                                                                                                | `For Each` over its field names, written out                                                                                                                                                                                                                                               | read the values with `CallByName`                                                                         |
| `for (x of m)` over a Map; over a string                                                                                                                            | `For Each` over the keys, each item `Array(key, value)`; `For` over `Mid$`                                                                                                                                                                                                                 | none                                                                                                      |
| `q.a.b.c = 5` on nested object literals or typed objects                                                                                                            | `q("a")("b")("c") = 5`; a key that may be missing is read with `TsSupport.DictGet`                                                                                                                                                                                                         |                                                                                                           |
| a member of a value of unknown kind (`any`)                                                                                                                         | `TsSupport.GetMember`, `SetMember` or `CallMember`, which look when the program runs whether it is a Dictionary or an object of a class                                                                                                                                                    | slower than a typed value                                                                                 |
| a change to an array in an object, Map, field or closure (`o.list.push(1)`, `grow(o.list, 1)`)                                                                      | the array is taken out, changed and stored back                                                                                                                                                                                                                                            |                                                                                                           |
| an array under two names (`const xs = o.list; xs.push(1)`)                                                                                                          | the other name is assigned again after the change; where no statement can do that, both hold an object of a small class, `SharedList`, that has the array in `items`                                                                                                                       | an error for an array that TypeScript itself makes, such as a rest parameter                                           |
| a function value with default, optional or rest parameters                                                                                                          | `Optional ByVal x As Variant`, given its default when `IsMissing` or `IsEmpty`; a rest parameter is one array, made by `TsSupport.RestItems`                                                                                                                                               | `undefined` takes the default as well                                                                     |
| a name of the program that VBA's library has (`join`, `left`, `err`)                                                                                                | the name stays, and the library is written `VBA.Join` where the name hides it                                                                                                                                                                                                              | names that are VBA keywords are renamed                                                                   |
| `{ ...a, x: 1, ...b }`                                                                                                                                              | `TsSupport.MergeObjects(a, TsSupport.NewObject("x", 1), b)`                                                                                                                                                                                                                                | later parts win                                                                                           |
| a library function as a value (`xs.map(Number)`, `const f = Math.max`)                                                                                              | a function of its own that calls it                                                                                                                                                                                                                                                        |                                                                                                           |
| `typeof v` of an unknown value                                                                                                                                      | `TsSupport.TypeOfValue`                                                                                                                                                                                                                                                                    |                                                                                                           |
| `f(...xs)` through a function value                                                                                                                                 | `f.ApplyAll(xs)`                                                                                                                                                                                                                                                                           | arrays among its arguments are copies                                                                     |
| `for (x of xs)` over a variable declared before the loop                                                                                                            | `For Each` with a variable of its own                                                                                                                                                                                                                                                      | the variable keeps the last item, where VBA would leave it Empty                                          |
| `xs.join()` of items that are no text or numbers                                                                                                                    | `TsSupport.JoinText`                                                                                                                                                                                                                                                                       |                                                                                                           |
| `a[i++] += x`, `a[f()]++`                                                                                                                                           | the index in a temporary, then the assignment                                                                                                                                                                                                                                              | the index is evaluated once                                                                               |
| a `case` whose test needs a statement (`case i++:`)                                                                                                                 | `If ... Then GoTo` for each case, in order                                                                                                                                                                                                                                                 | later tests do not run after a match                                                                      |
| a loop left by `continue outer`, or by an error a `catch` in the same function takes, or that changes the array it walks                                            | a `For` or `Do While` over the array's index: `For Each` would keep the array locked and raise error 10                                                                                                                                                                                    |
| arrow function or function expression, no captured variables                                                                                                        | hoisted `Public Function <Proc>_<name>`; the value is `TsSupport.MakeFunction(New <Module>Fn, id, env)`                                                                                                                                                                                    | a function value is an object: call it with `.Apply(...)` (up to the parameters it declares)              |
| closure (captures variables)                                                                                                                                        | the same, with the shared variables in a generated environment class (`<Module>Env`), one per loop turn                                                                                                                                                                                    | none: writes through the closure are seen by the enclosing function, and each loop turn has its own `let` |
| function used as a value (`apply(double)`)                                                                                                                          | a function value whose `Apply` calls it                                                                                                                                                                                                                                                    | as above                                                                                                  |
| a method used as a value (`list.map(box.add)`, `const { add } = box`, `if (shape.area)`)                                                                            | a function that calls it, `(n) => box.add(n)`; for one that may be missing, `undefined` where the object has none                                                                                                                                                                          | reading a method twice gives two functions, which are not `===`                                           |
| `f.bind(box)`, `box.add.bind(box, 1)`, `f.call(box, 2)`, `f.apply(box, xs)`, `Reflect.apply`, `Shape.prototype.area.call(s)`                                        | the call itself, or a function with the first arguments given; `this.tick = this.tick.bind(this)` in a constructor is a field with one function                                                                                                                                            | a method of `prototype` that a class below replaces is refused                                            |
| `store.dispatch = (a) => { ... }` for a method                                                                                                                      | a field with the function; the method of the class is its first value                                                                                                                                                                                                                      | none                                                                                                      |
| `box[name](2)` with a method of any name                                                                                                                            | `TsSupport.CallMember`, which finds the member by its name while the program runs                                                                                                                                                                                                          | none                                                                                                      |
| `const { max } = Math`, `const log = console.log`, `Array.prototype.slice.call(xs, 1)`, `Math.max.apply(null, xs)`                                                  | the library's own function: `Math.max(...)`, `xs.slice(1)`                                                                                                                                                                                                                                 | none                                                                                                      |
| class used as a value (`find(Box)`, `new kinds[name](3)`, `x instanceof kind`, `map.get(x.constructor)`)                                                            | an object with the name of the class and two function values: `make`, which creates an instance, and `is`, which tests one                                                                                                                                                                 | as above                                                                                                  |
| nested `function` declaration                                                                                                                                       | a function value made where its scope starts                                                                                                                                                                                                                                               | as above                                                                                                  |
| immediately invoked function                                                                                                                                        | its body, written in place                                                                                                                                                                                                                                                                 | none                                                                                                      |
| `map`, `filter`, `forEach`, `reduce`, `some`, `every`, `find`, `findIndex`, `sort((a, b) => ...)`, `Array.from(xs, f)` with a function literal or a module function | a loop over the array, with the callback written in place (`sort` is a stable insertion sort)                                                                                                                                                                                              | none; a callback held in a variable goes through `.Apply`                                                 |
| `Uint8Array`, `Int32Array`, `Float32Array` and the other typed arrays of numbers                                                                                    | arrays of numbers; what is stored is made to fit: `TsSupport.TypedValue("Uint8", n)`                                                                                                                                                                                                       | over an `ArrayBuffer`, or a `subarray` stored into: refused                                               |
| template literal                                                                                                                                                    | `&` with each value converted as TypeScript converts it                                                                                                                                                                                                                                    | numbers as VBA writes them                                                                                |
| `c ? a : b`                                                                                                                                                         | a temporary set by `If ... Else` (`IIf` only when both sides are literals or variables)                                                                                                                                                                                                    | none (only the branch taken runs)                                                                         |
| `a?.b`, `a?.(x)`, `a ?? b`, `??=`, `\|\|=`, `&&=`                                                                                                                   | temporaries and `If` tests: `IsEmpty`, `IsNull`, `Is Nothing`                                                                                                                                                                                                                              | `undefined` and `null` are `Empty`, `Null` and `Nothing`                                                  |
| destructuring (declarations, also at the top of a file, assignments, parameters, `for ... of`)                                                                      | a temporary and one assignment per part                                                                                                                                                                                                                                                    | none                                                                                                      |
| spread in an array literal or a call                                                                                                                                | `TsSupport.ArrayConcat` of the parts; the items as arguments, also of a tuple (`move(point(0), point(1))`); a packed array for a rest parameter                                                                                                                                            | a rest parameter that a call spreads into is one array argument                                           |
| default parameter VBA cannot hold as a constant                                                                                                                     | `Optional ... As Variant`, set when `IsMissing`                                                                                                                                                                                                                                            | none                                                                                                      |
| `switch` with a case that falls through                                                                                                                             | A dispatch followed by labelled case bodies in source order                                                                                                                                                                                                                                | none                                                                                                      |
| `continue`, labelled `break`/`continue`, `break` in a block                                                                                                         | `GoTo` a label where the jump lands                                                                                                                                                                                                                                                        | none                                                                                                      |
| `try`/`catch`/`finally`                                                                                                                                             | `On Error GoTo` with labels; `finally` runs after the try, the catch, a jump out of them or an unhandled error                                                                                                                                                                                     | the catch variable holds the error's `Description`; `e.message` reads it                                  |
| `throw value`                                                                                                                                                       | `Err.Raise vbObjectError + 513, , text`                                                                                                                                                                                                                                                    | what is thrown is kept as text                                                                            |
| a class beside other declarations                                                                                                                                   | a class module of its own                                                                                                                                                                                                                                                                  | none                                                                                                      |
| `new C(args)` with a parameterised constructor                                                                                                                      | `TsSupport.NewC(args)`, which makes the object and calls its `Init`                                                                                                                                                                                                                        | none                                                                                                      |
| parameter properties (`constructor(private n: number)`)                                                                                                             | a field set by `Init`                                                                                                                                                                                                                                                                      | none                                                                                                      |
| field and module variable initial values                                                                                                                            | `Class_Initialize`; an `Initialise` procedure each procedure of the module calls first                                                                                                                                                                                                     | none                                                                                                      |
| interfaces and type aliases                                                                                                                                         | a `Type` for a plain record shape; otherwise left out with a note                                                                                                                                                                                                                          | object values are Dictionaries                                                                            |
| interface with methods                                                                                                                                              | a class module for `Implements`, with the members of the interfaces it extends; a class that leaves out optional members gets them, undefined; a variable of it is `As Object` where a class has more than the interface                                                                   | none                                                                                                      |
| an object of a class where a type asks only for fields: `label(user)` of `label(x: { id: number })`                                                                 | the type says nothing then: `TsSupport.GetMember(x, "id")` reads an item of a Dictionary and a member of the object                                                                                                                                                                        |
| string enum; `const` object of constants                                                                                                                            | one constant per member (`Color_Red`); an object used as a value is a Dictionary                                                                                                                                                                                                           | none                                                                                                      |
| an enum as a value: `Color[c]`, `Object.values(Mode)`, `for (const k in Mode)`                                                                                      | a Dictionary of its members beside the `Enum`                                                                                                                                                                                                                                              | none                                                                                                      |
| object literal, `Map`, `Set`                                                                                                                                        | `Scripting.Dictionary` (`o.a` is `o("a")`, `k in o` is `Exists`, `delete o.a` is `TsSupport.DictDelete`, a Set's values are its keys)                                                                                                                                                      | Windows only (a Mac needs a Dictionary class); number keys of an object keep the order they were added in |
| `xs[i]` where the program asks whether it is there; `xs[i] = v` past the end                                                                                        | `TsSupport.ArrayItem(xs, i)`, which is Empty; `TsSupport.ArrayPut xs, i, v`                                                                                                                                                                                                                | any other read of an item that is not there raises error 9                                                |
| `Object.keys`, `values`, `entries`, `fromEntries`, `assign`, `groupBy`, `hasOwn`, `freeze`                                                                          | `Keys`, `Items`, `TsSupport.Entries`, `TsSupport.FromEntries`, `TsSupport.AssignObject`, `TsSupport.GroupBy`, `Exists`, left out; `KeysInOrder` where keys may be whole numbers; `FieldsOf` for an object of a class                                                                       | a Dictionary cannot be frozen                                                                             |
| `structuredClone(x)`                                                                                                                                                | `TsSupport.Clone(x)`: arrays and Dictionaries are copied at every level                                                                                                                                                                                                                    | none                                                                                                      |
| string methods                                                                                                                                                      | `Mid$`, `InStr`, `Replace`, `Split`, `UCase$`, `Trim$`, `TsSupport.StrPadStart` and the like                                                                                                                                                                                               | none                                                                                                      |
| array methods (`push`, `pop`, `slice`, `splice`, `indexOf`, `concat`, `join`, `flat`, `toSorted`, `with`, `keys`, ...)                                              | `TsSupport.ArrayPush` and the like on the Variant array, `Join`, `UBound`                                                                                                                                                                                                                  | none                                                                                                      |
| `Math.*`                                                                                                                                                            | `Abs`, `Int`, `Fix`, `Sqr`, `Sgn`, `Log`, `Exp`, `^`; `Math.round` uses `TsSupport.JsRound` for finite numbers; `max`/`min` are `TsSupport.MaxOf`/`MinOf`                                                                                                                                  | `Math.random` is `Rnd` (call `Randomize` for a new sequence)                                              |
| `parseInt`, `parseFloat`, `Number(x)`                                                                                                                               | `TsSupport.ParseInt(s)`, `TsSupport.ParseFloat(s)`, `TsSupport.ToNumber(x)`                                                                                                                                                                                                                | other text gives 0 or error 13, and Null where the program asks `isNaN` (TypeScript: `NaN`)               |
| `a + b` where a type is not known                                                                                                                                   | `TsSupport.Add(a, b)`, which joins text and adds numbers                                                                                                                                                                                                                                   | none                                                                                                      |
| `(function go(i) { ... go(i + 1); })(0)`                                                                                                                            | a function of its own, declared before the statement                                                                                                                                                                                                                                       |
| `b - a`, `d / 1000` where a value may be a Date                                                                                                                     | `TsSupport.MomentOr(b) - TsSupport.MomentOr(a)`, which counts milliseconds for a Date                                                                                                                                                                                                      |
| `arguments`                                                                                                                                                         | a `ParamArray`, or one array where the function is a value                                                                                                                                                                                                                                 |
| `a == b` where the two may be of different kinds                                                                                                                    | `TsSupport.LooselyEqual(a, b)`: `"5"` equals 5, `""` equals 0                                                                                                                                                                                                                              |
| `var x` used outside the block it is in, or above its declaration                                                                                                   | a variable declared at the top of the procedure                                                                                                                                                                                                                                            |
| `24 * 60 * 60 * 1000`, `i * i`                                                                                                                                      | `24 * 60 * 60# * 1000`, `i * 1# * i`: a Double where a whole number could overflow                                                                                                                                                                                                         | none                                                                                                      |
| `Infinity`, `NaN`                                                                                                                                                   | the largest Double; Null                                                                                                                                                                                                                                                                   | good for comparisons; prints as a number unless it comes from arithmetic                                  |
| `a / b`, `a % b`, `Math.sqrt(x)` or `Number(text)` that the program asks about: `isNaN(n)`, `isFinite(n)`, `n === Infinity`, `n \|\| 0`, `if (n)`                   | `TsSupport.Calculate(a, "/", b)`, `SquareRoot`, `NumberOrNull`; what holds the number is a Variant, up to where the program asks                                                                                                                                                           | elsewhere `a / b`, and a zero divisor is error 11 (error 6 for `0 / 0`)                                   |
| `n.toFixed(d)`, `n.toString(radix)`                                                                                                                                 | `Format$(n, "0.00")`, `Oct$`/`CStr`/`LCase$(Hex$)` or `TsSupport.IntToRadix` for bases 2..36                                                                                                                                                                                               | `d` is from 0 to 100, or error 5; half     is rounded up in decimal (`15705.65` gives `15705.7`)          |
| `console.log`                                                                                                                                                       | `Debug.Print`, values written as Node prints them (`true`, `[ 1, 'a' ]`, `{ a: 1 }`)                                                                                                                                                                                                       | numbers as VBA writes them (15 significant digits, the system's decimal separator)                        |
| `console.table(rows, names)`                                                                                                                                        | `Debug.Print` of `TsSupport.TableText`                                                                                                                                                                                                                                                     | the table is drawn with plus signs, dashes and bars                                                       |
| `typeof x`                                                                                                                                                          | `TsSupport.TypeOfValue(x)`: `"string"`, `"number"`, `"boolean"`, `"undefined"`, `"object"`                                                                                                                                                                                                 | a function value is an `"object"`                                                                         |
| `x instanceof Map` or `Set`                                                                                                                                         | `TypeName(x) = "Dictionary"`                                                                                                                                                                                                                                                               | an object literal passes too                                                                              |
| `async` functions and `await`                                                                                                                                       | ordinary procedures; `await f()` is the call                                                                                                                                                                                                                                               | VBA runs them synchronously                                                                               |
| `x \| 0`, `~~x`, `a & b`, `a ^ b`, `~x`, `x << n`, `x >> n`, `x >>> n`                                                                                              | `And`, `Or`, `Xor`, `Not` and a division by a power of 2 for whole numbers; `TsSupport.ToInt32`, `ShiftLeft`, `ShiftRight` and `ShiftRightZero` where an operand may have a fraction or more than 32 bits                                                                                  | none                                                                                                      |
| `debugger`                                                                                                                                                          | `Stop`                                                                                                                                                                                                                                                                                     | none                                                                                                      |
| `class B extends A`, `super`, abstract classes                                                                                                                      | `B` written with the members of `A`; a replaced one, and the constructor of `A`, as Private members of `B`                                                                                                                                                                                 | what is declared as an `A` is `As Object`                                                                 |
| `class B extends Mixin(A)`, with `const Mixin = (Base) => class extends Base { ... }`                                                                               | `class MixinA`, which is `A` with the members of the mixin, and `B` with that as its base                                                                                                                                                                                                  | a mixin that takes more than the class is refused                                                         |
| static members, `static { }`                                                                                                                                        | variables and procedures of the module (`Account.count` is `Account_count`), set by its `Initialise`                                                                                                                                                                                       | none                                                                                                      |
| `#count`                                                                                                                                                            | a `Private` member                                                                                                                                                                                                                                                                         | `Public` when another object of the class uses it                                                         |
| `namespace A { ... }`, with inner ones and ones in several parts                                                                                                    | a module named `A`; what it uses of the file around it is shared between the two                                                                                                                                                                                                           |
| files in folders (`./shapes` for `shapes/index.ts`, `@/lib/utils`)                                                                                                  | one module each: the folder names an `index.ts`, and files of one name (`libUtils`, `uiUtils`)                                                                                                                                                                                             |
| `Object.create(Shape)` of an object literal of the file                                                                                                             | an object of the class that `Shape` is the first one of                                                                                                                                                                                                                                    |
| fields that no class declares (`this.lines = []`, `error.code = 'E1'`)                                                                                              | `Public` variables of the class; an Error that gets one is of a class `DetailedError`                                                                                                                                                                                                      |
| `function Box(n) { this.n = n; }` with `Box.prototype.add = function () { ... }`, `Object.create`, `util.inherits`                                                  | the class that they stand for                                                                                                                                                                                                                                                              |
| `Object.assign(Box.prototype, sized, { ... })`, and a helper of the program that copies members: `extend(Box.prototype, sized)`                                     | the methods of the class                                                                                                                                                                                                                                                                   |
| `constructor(key) { if (all[key]) return all[key]; ... }`: a constructor that gives another object                                                                  | a static method of the class that makes the object or gives the other one; `new Box(key)` calls it. Refused where the class extends another or is extended                                                                                                                                 |
| `function define(rate) { return class Model { ... rate ... }; }`: classes that a function or a loop makes, also below each other                                    | a class module whose objects get the variables, and an object that stands for the class (`make`, `is` and its static members), one for each call; a variable that changes is kept in an object they share                                                                                  |
| `const withLog = (Base, log) => class extends Base { ... }`, called with a class of the program                                                                     | `withLogJob(log)`, a copy of the function for each class that a call names                                                                                                                                                                                                                 |
| `for (const key in row) this[key] = row[key]` in a class of plain JavaScript                                                                                        | the field of that name, or an item of `OtherFields`, a Dictionary that each object of the class has                                                                                                                                                                                        |
| `router.use = function () { this... }` of a function, and `Object.assign(router, methods)`                                                                          | a function of the module; `this` is the function or the object that gets the method                                                                                                                                                                                                        |
| `Object.defineProperty(store, key, { get, set })` with a key known at run time                                                                                      | an object of the class `TsProxy`, which asks a map of accessors first                                                                                                                                                                                                                      |
| `Object.create(Object.getPrototypeOf(x))`, `new this.constructor()`                                                                                                 | a new object of the class of `x`, whose constructor only the second form runs                                                                                                                                                                                                              |
| `Model.extend({ ... })`, `createClass({ ... })`, `Class.extend` with `this._super()`, `makeError('NotFound')`                                                       | the class that each call makes, with what it was given; the call has to be at the top level of a file                                                                                                                                                                                      |
| `Object.create(shape)`, `{ __proto__: shape }`, `Object.setPrototypeOf(circle, shape)`, `Object.create(parent.vars)`                                                | an object of the class that `shape` becomes; for plain data, one that looks in the parent when it is read                                                                                                                                                                                  |
| `var o = Object.create(C.prototype); C.apply(o, args);` of a parameter `C`                                                                                          | `new C(...args)`, which the object of the class makes                                                                                                                                                                                                                                      |
| `require('./lib')`, `module.exports`, `exports.total = ...`                                                                                                         | the module, as with `import` and `export`                                                                                                                                                                                                                                                  |
| code at the top level of a file (`register(...)`, a loop)                                                                                                           | a function that the `Initialise` procedure of the module calls in its place, also for a file that is only imported                                                                                                                                                                         |
| a script (a file with no exports that nothing imports); `main();` at the end                                                                                        | a procedure `main` with the statements; the call is left out                                                                                                                                                                                                                               |
| `namespace A` that adds to a class, a function or an enum `A`                                                                                                       | variables and procedures of the module: `Box.sides` is `Box_sides`                                                                                                                                                                                                                         |
| properties of a function: `tick.count = 0`, `Object.assign(f, { count: 0 })`                                                                                        | variables of the module, `tick_count`; where the function is made again or handed on, a Dictionary that the function object keeps (`TsSupport.GetMember(f, "count")`)                                                                                                                      |
| generators (`function*`, `yield`, `yield*`) that end and only give values                                                                                           | a function that returns its values in an array                                                                                                                                                                                                                                             | runs to its end before the first value is used                                                            |
| other generators (endless, async, driven with `next()`, `return()` or `throw()`, or with effects between values), and iterators and iterables written by hand       | a class whose `moveNext` runs to the next `yield` and whose `current` is the value; `for ... of`, spread, destructuring, `Array.from` and `yield*` ask it for one value at a time                                                                                                          | only the message of an error given to `throw()` is kept; `await` is synchronous                           |
| `` tag`a${x}b` ``, `String.raw`                                                                                                                                     | a call of the tag; the text                                                                                                                                                                                                                                                                | none                                                                                                      |
| object literals with accessors or methods that use `this`, class expressions, classes and enums in functions                                                        | classes and enums of the module; an interface is a class module too where one of its literals has a getter; what one in a function uses of that function is given to its constructor                                                                                                       | a variable that changes afterwards cannot be given along, and the class is refused                        |
| `/a+/g`, `new RegExp(s)`, `test`, `exec`, `lastIndex`, `match`, `matchAll`, `replace`, `search`, `split`                                                            | a `VBScript.RegExp` object; a match is an array of its text and groups, or a Dictionary when the program reads its `index`. A program that needs more (lookbehind, `\p{...}`, `\u{...}`, the `y`, `u`, `v` or `d` flag, `lastIndex`) uses `TsSupport.NewPattern`, a matcher written in VBA | Windows only; the matcher is slower; `source` shows other than ASCII characters as `\u` escapes           |
| `s.replace(x, f)` with a function                                                                                                                                   | `TsSupport.StrReplaceWith`, which calls `f` for each match                                                                                                                                                                                                                                 | up to six parameters                                                                                      |
| `JSON.stringify`, `JSON.parse`, with a function or a list of names                                                                                                  | `TsSupport.JsonText` and `TsSupport.JsonParse`: Dictionaries, arrays, values and objects of classes (`toJSON`, else their fields)                                                                                                                                                          | a Map is written as the object of its keys                                                                |
| `10n`, `BigInt(x)`, BigInt arithmetic, bit operators, `BigInt.asIntN`, `toString(16)`                                                                               | a `Decimal` below 10^28, an array of Longs above, through `TsSupport.Big...` procedures                                                                                                                                                                                                    | `<` between large BigInts of type `any` raises error 13                                                   |
| names Office refuses to have declared (`get`, `to`, `date`, `_x`; a member `release`)                                                                               | another name (`getValue`, `x`), the same one everywhere                                                                                                                                                                                                                                    | none                                                                                                      |
| `new Promise`, `then`, `catch`, `finally`, `Promise.all` and the like, an async function that is not awaited                                                        | `TsSupport.PromiseNew`, `PromiseThen`, ...: Dictionaries settled from a queue                                                                                                                                                                                                              | the queue runs while an `await` waits and before the entry procedure ends                                 |
| `setTimeout`, `setInterval`, `queueMicrotask`                                                                                                                       | `TsSupport.TimerStart`, `QueueJob`                                                                                                                                                                                                                                                         | the entry procedure ends after the last timer                                                             |
| `fetch`                                                                                                                                                             | `TsSupport.Fetch`: an `MSXML2.ServerXMLHTTP` request                                                                                                                                                                                                                                       | Windows only; VBA waits for the answer; no cookies                                                        |
| `Symbol()`, `Symbol.for`                                                                                                                                            | a text no other value has                                                                                                                                                                                                                                                                  | `typeof` is known from the type or the text                                                               |
| `new Proxy(o, { get, set, ... })`                                                                                                                                   | an object of the class `TsProxy`                                                                                                                                                                                                                                                           | only for object literals and records                                                                      |
| `Reflect.get` and the like, `globalThis.x`, `import('./x')`                                                                                                         | the operator, the variable, the module                                                                                                                                                                                                                                                     | modules are loaded from the start                                                                         |
| `WeakRef`, `WeakMap`, `WeakSet`                                                                                                                                     | the object itself, a Dictionary                                                                                                                                                                                                                                                            | strong references                                                                                         |
| `toLocaleString`, `Intl.NumberFormat`, `Intl.DateTimeFormat`                                                                                                        | `TsSupport.NumberText`, `DateText`                                                                                                                                                                                                                                                         | the locale's marks are fixed when translated                                                              |
| `a.localeCompare(b)`, with `numeric`, `sensitivity` and `caseFirst`; `Intl.Collator`                                                                                | `TsSupport.LocaleCompare`, which compares letters, then accents, then capitals                                                                                                                                                                                                             | the order of most languages: a locale with its own place for some letters (`sv`, `es`) gives a message    |
| `new Date(y, m, d)`, `new Date(text)`, `new Date(ms)`, `getFullYear()`, `getTime()`, `toISOString()`, ...                                                           | `DateSerial`, `TsSupport.ParseDate`, `DateFromMs`, `Year`, `DateMs`, `IsoText`, ...                                                                                                                                                                                                        | as where the time zone is UTC                                                                             |
| `d.setDate(n)` and the other setters                                                                                                                                | `d = TsSupport.DateWith(d, "day", n)`                                                                                                                                                                                                                                                      | only for a variable `new Date(...)` made that nothing else holds                                          |
| `eval('...')`, `new Function('...')` with constant text                                                                                                             | the code itself                                                                                                                                                                                                                                                                            | none                                                                                                      |
| `class B extends Error`, `e instanceof B`, an error in a variable                                                                                                   | a class `TsError` the others are written from; `throw` is `TsSupport.ThrowValue` (Source is the class, Description the message) and `catch` takes the object back with `TsSupport.TakeThrown`                                                                                              | none                                                                                                      |
| `class B extends Map`, `Set` or `Array`                                                                                                                             | a class that holds the Dictionary or array in a field, which gets what the class does not have itself                                                                                                                                                                                      | `map`, `filter` and `slice` give a plain array                                                            |
| a whole module as a value: `combine(reducers)` after `import * as reducers`                                                                                         | an object with what the module exports                                                                                                                                                                                                                                                     |                                                                                                           |
| `f.call(o, x)`, `f.apply(o, xs)`, `f.bind(o)` of a function that says `this`; `{ greet: hello }`                                                                    | the object is left with the support module, and the function takes it from there as its first statement                                                                                                                                                                                    |                                                                                                           |
| `require('events')`, `import { EventEmitter } from 'node:events'`                                                                                                   | a class `EventEmitter` of the program, with the methods that the program names                                                                                                                                                                                                             |                                                                                                           |
| `fs`, `fs/promises`: text files, folders, `stat`, copies, renames, removals                                                                                         | support procedures over `Open ... For Binary`                                                                                                                                                                                                                                              | text only as UTF-8; the errors have `code` and `path`                                                     |
| `path`, `assert`, `util` (`promisify`, `inherits`, `isDeepStrictEqual`), `os`                                                                                       | functions of the program itself, with what it uses                                                                                                                                                                                                                                         | `path` is the one of Windows                                                                              |
| `process.cwd()`, `env`, `exit`, `stdout.write`, `__dirname`, `require.main === module`                                                                              | `CurDir$`, `Environ$`, `End`, `Debug.Print`                                                                                                                                                                                                                                                | no arguments; `__dirname` is the current folder                                                           |
| a decorator of the program                                                                                                                                          | applied where the class is written: the member calls the original as a Private `xOriginal`                                                                                                                                                                                                 | what the decorator does once runs with the module's start                                                 |
| `accessor x = 1`                                                                                                                                                    | a Private variable with `Property Get` and `Let`                                                                                                                                                                                                                                           | none                                                                                                      |
| `new.target`, `this.constructor`, `x.constructor === C`                                                                                                             | the class itself, known in each class; `TypeName(x) = "C"`                                                                                                                                                                                                                                 | none                                                                                                      |
| `[KEY]() {}`, `'do-it'() {}`                                                                                                                                        | the member under the name the constant gives, `do_it` where VBA has no such name                                                                                                                                                                                                           | none                                                                                                      |
| an object literal with methods that shares a variable                                                                                                               | a class; the variable is in a `SharedNumber` (`SharedText`, ...) object both use                                                                                                                                                                                                           | none                                                                                                      |

<!-- #endregion substitutes -->

For finite numeric arguments and representable results, `Math.hypot` uses a generated VBA
helper that scales before squaring, avoiding intermediate overflow or underflow. VBA has no
equivalent for JavaScript infinity or NaN results. `Math.atan2(y, x)` also uses a generated
helper, preserving quadrants and axes for finite numeric arguments without dividing by zero or
overflowing the intermediate ratio. It does not preserve JavaScript signed zero.
`Math.log1p(x)` preserves tiny finite inputs that would round to zero with `Log(1 + x)`;
it requires `x > -1` and does not preserve signed zero.
`Math.expm1(x)` also preserves small values near zero, for finite inputs and results VBA can
represent. It does not preserve signed zero or JavaScript infinity or NaN.
`Math.cbrt(x)` computes the real cube root of a finite number, including negative inputs, using
a generated VBA helper. It does not preserve signed zero or JavaScript infinity or NaN.

For string `indexOf` and `lastIndexOf`, the VBA output preserves an optional numeric starting
position with TypeScript's truncation and clamping. An omitted or undefined position searches
from the beginning for `indexOf` and from the end for `lastIndexOf`. Empty search strings return
the clamped position. Positions count UTF-16 code units.

A dynamic `lastIndexOf` selects string or dense-array search at runtime. An omitted position
searches both from the end; an explicit `undefined` searches arrays from index zero but still
searches strings from the end. The generated VBA accepts finite numeric and Boolean positions,
as well as `null` and `undefined`; sparse arrays and object-valued string needles are not supported.

When the receiver type is only known at runtime, `indexOf` and `includes` use the same finite
starting-position rules for strings and dense arrays: a negative array offset counts from the
end, while a negative string offset clamps to zero.

String `codePointAt` also counts UTF-16 code units. At the start of a valid surrogate pair it
returns the full Unicode code point; at an unpaired surrogate, or at the second unit of a pair,
it returns that code unit. The generated VBA returns `Empty` for an out-of-range index, representing
TypeScript's `undefined`.

For finite numeric arguments, `String.fromCodePoint` emits ordinary VBA that builds the UTF-16
string, including surrogate pairs for supplementary code points. With no arguments it returns an
empty string. Negative, fractional and out-of-range numbers raise VBA error 5 instead of
JavaScript's `RangeError`.

`String.fromCharCode` treats each finite numeric argument as one UTF-16 code unit: it truncates
fractions toward zero and wraps to the unsigned 16-bit range before constructing the character.
With no arguments it returns an empty string.

A construct with no meaningful VBA rendering is a `subset` error at its TypeScript line and column,
written as a `' (not converted: ...)` comment, and the rest of the module is still written. Each
message says why and what to write instead:

<!-- #region refusals -->

| TypeScript                                                                                                                                                                                                                                            | Why it has no VBA form                                             | Write instead                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `arguments` in a generator; iterator helpers (`it.map`, `it.take`); a function in a loop of a generator that keeps a changing variable of the loop; an array that a generator and its caller both change, unless it is a local variable of the caller | VBA cannot suspend a procedure, and copies arrays                  | declare the parameters; `for ... of` or `[...it]`; declare the variable before the loop; keep the array in a local variable or an object both have |
| `eval`, `new Function` of text made at run time                                                                                                                                                                                                       | VBA cannot run code made at run time                               | the code itself, or `Application.Run` a procedure by name                                                                                          |
| a `Proxy` with other traps or of a class instance; other `Reflect` methods; members named by a symbol                                                                                                                                                 | VBA cannot intercept member access, and its names are fixed        | a class with Property procedures; a plain name                                                                                                     |
| a change to an array that TypeScript itself makes, a rest parameter for one, and that is also held where the translator cannot store it back                                                                                                          | VBA copies an array where TypeScript shares it                     | change a copy (`[...xs]`), or hold it in an object                                                                                                 |
| `import()` or `require` of a path known at run time or outside the program                                                                                                                                                                            | all modules of a VBA project are loaded together                   | call the module directly                                                                                                                           |
| `fetch` with a signal or a stream; a locale, time zone or unit not known when translating                                                                                                                                                             | no VBA library for them                                            | `MSXML2.ServerXMLHTTP`; `Format`                                                                                                                   |
| arithmetic, `===`, text or setters of a `Date`                                                                                                                                                                                                        | VBA counts days, TypeScript milliseconds of universal time         | `DateDiff`, `DateAdd`, the fields                                                                                                                  |
| a decorator that is not a function of the program, takes a third parameter (the older experimental form), is on a parameter, keeps what it decorates as a value, or gives back something a run decides                                                | VBA runs no code when a class is declared                          | call the function on the object after it is created                                                                                                |
| a class member whose name only a run tells                                                                                                                                                                                                            | VBA fixes the names of a class                                     | a name, or a Map                                                                                                                                   |
| a static member of a class that is used as a value (`const C = Shape; C.create()`)                                                                                                                                                                    | the value is an object that makes and tests instances              | name the class, or pass a function                                                                                                                 |
| a store into an inherited static member through the subclass                                                                                                                                                                                          | TypeScript makes a new member there                                | declare it in the subclass                                                                                                                         |
| `class B extends Date`, `Promise` or another library class                                                                                                                                                                                            | VBA's own objects cannot be extended                               | a class that holds one in a field                                                                                                                  |
| `\q{...}` with several characters, `\p{RGI_Emoji}` and the like, `\k<n>` when two groups are named `n`                                                                                                                                                | the matcher takes one character at a time and one group for a name | alternatives (`(?:ab\|c)`); other names                                                                                                            |

<!-- #endregion refusals -->

VBA is case-insensitive: two names that differ only in case in one scope are one VBA name. Variables
of one function get different names then; other names are reported as a `name` error.

## How close the round trip comes

Over the vba-interpreter conformance corpus (285 cases, 401 program modules besides the harness),
VBA translated to TypeScript and back (`src/reverse/roundtrip.test.ts`):

| Result                                                                             | Modules |
| ---------------------------------------------------------------------------------- | ------- |
| **exact**: the same tokens and comments (keyword case, spacing, blank lines aside) | 69      |
| **equivalent**: the same program once what VBA treats alike is normalised          | 332     |
| **different**                                                                      | 0       |

Equivalent normalises `Dim a, b` against two `Dim`s, a single-line against a block `If`,
`x.Item(k)` against `x(k)`, `c!k` against `c("k")`, `Select Case` on a variable against an `If`
chain, `While ... Wend` against `Do While`, implicit `Public`, `ByRef` and `Variant`, defaults
equal to the type's initial value, and the position of `Dim` statements in a procedure
(`src/reverse/test-support/vba-compare.ts`). Most exact misses are an added `Public` or `ByVal`.
Both known-difference lists in `src/reverse/roundtrip-known.json` are empty.
Run back through the interpreter, all 285 round-tripped programs print what Excel printed.

The translated TypeScript itself, run on the helpers (`src/translate/semantic.test.ts`), matches
Excel in all 285 cases, including numeric Variant subtypes. The expected differences list
in `src/translate/semantic-known.json` is empty. These results cover the captured programs
and leave the object model and language limitations described above.
