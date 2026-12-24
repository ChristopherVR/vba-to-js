---
title: Translate to TypeScript
description: Turn VBA modules into readable TypeScript that keeps the names, comments and types, and read what did not translate exactly.
---

# Translate to TypeScript

The translator turns VBA modules into TypeScript a person can read, review and keep. It keeps the
names, the comments and the shape of the program: a standard module becomes a TypeScript module,
a class module a class, a declared VBA type a TypeScript type. This page translates a module and
explains what you get back.

## Install

```sh
npm install vba-to-js
```

## Translate a module

`translateModule` takes one module (its name, its kind and its source, as the VBA editor exports
it) and returns the TypeScript:

<<< @/examples/translate-module.ts

<<< @/examples/translate-module.output.txt [output]

What happened:

1. The module was parsed and checked with VBA's rules, so a name that is not declared or a call
   with the wrong arguments is reported, as the VBA editor would.
2. `Public` members became exports; the `Private` ones stay inside the module.
3. The comment came along, and the `Option Explicit` line was kept as a `// @vba` pragma, so the
   [reverse translator](./reverse) can write it back.
4. `Currency` and `Double` became type aliases of `number`, and the store into a `Currency`
   result goes through `asCurrency`, because VBA rounds there and JavaScript would not.
5. `Round`, `Format` and `Debug.Print` come from the [helpers](./helpers), which do what VBA's
   library does: `Round` rounds half to even, `Format` follows VBA's format codes. The module
   imports them from `./vba-helpers.js`, which the result's `support` holds: just the helpers the
   module uses, and a `.d.ts` for them.

Where the types allow it the translator uses plain JavaScript operators; a Variant operand goes
through a helper (`vbAdd`, `vbEq`, `Concat`) so that `"1" + 2` behaves as VBA defines it. The
page [How VBA becomes TypeScript](./translation) shows every construct.

## Run the translation

Write the modules and the support files into one folder and the project runs as it is, in Node,
Deno, Bun, a browser or a Worker, with nothing installed. `configureHelpers`, exported by
`vba-helpers.js`, sets where `Debug.Print` writes, the dialogs and the regional settings:

<<< @/examples/run-translated.ts

<<< @/examples/run-translated.output.txt [output]

A project that would rather share one copy of the helpers sets `helpers: 'import'`: its modules
then import `vba-to-js/helpers`, and the project depends on the vba-to-js package.

## A whole project

`translateModules` takes every module of a project at once, so a call from one module to
another, a user-defined type declared elsewhere or a ByRef argument written by another module's
procedure is known:

<<< @/examples/translate-project.ts

<<< @/examples/translate-project.output.txt [output]

Each `TranslatedModule` has the `name`, the `fileName` to write (`Module1.ts`, `Account.ts`), the
`code`, a source `map` from the TypeScript back to the VBA, and the module's `diagnostics`.

## Diagnostics

Nothing is dropped silently: every construct either translates exactly or gets a diagnostic with
the VBA line and column it is about.

| Code           | Meaning                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `parse`        | The VBA does not parse.                                                                             |
| `semantic`     | It parses but does not compile (an undeclared name, a wrong call).                                  |
| `unsupported`  | A construct with no TypeScript form. The output raises error 445 at that point.                     |
| `unstructured` | A `GoTo`, `GoSub` or `Resume` jump the state machine cannot express.                                |
| `name`         | A module name that is not an identifier, repeats another's or names an output file; not translated. |
| `semantics`    | Translated, but TypeScript behaves differently in a corner VBA defines (the message says how).      |

Each diagnostic also has a severity. An `error` means the TypeScript does not do what the VBA
did (it does not compile, or a jump could not be structured); a `warning` or `info` marks code
that translated but deserves a look. The [command line](./cli) exits with 1 when a module has an
error.

## Options

`translateModule(input, options)` and `translateModules(inputs, options)` accept:

| Option           | Default                                   | What it does                                                                                                                                                                                                          |
| ---------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `helpers`        | `'standalone'`                            | `'standalone'` writes `vba-helpers.js` into `support`; `'import'` imports `vba-to-js/helpers` instead.                                                                                                                |
| `helpersImport`  | `'./vba-helpers.js'`                      | The module the helpers are imported from (`'vba-to-js/helpers'` in import mode); giving one implies `helpers: 'import'`.                                                                                              |
| `hostImport`     | `'./host.js'` (`'./host'` in import mode) | The module that exports `host`, the object that stands for Excel, Word or PowerPoint ([host objects](./translation#host-objects)).                                                                                    |
| `hostGlobals`    | `OFFICE_HOST_GLOBALS`                     | The names read from `host` (`Application`, `Range`, `Worksheets`, ...).                                                                                                                                               |
| `naming`         | `'keep'`                                  | `'camelCase'` lower-cases the first letter of procedures, variables and parameters. Only `'keep'` translates back to the same VBA.                                                                                    |
| `overflowChecks` | in error-handling code                    | Store whole-number arithmetic through `CLng` and `CInt`, so an overflow raises error 6 as in VBA, and find the row of `rows(i).Total = Sum()` after `Sum` ran.                                                        |
| `exactNumbers`   | none                                      | `'bigint'` or `'string'`: add `exact` members that give JavaScript every digit of a LongLong, Currency or Decimal: `M.exact.Total()`, `account.exact.Balance`. Without it, a number that does not fit raises error 6. |
| `async`          | `false`                                   | Write `async` functions that await the host, dialogs and files where VBA needs them ([asynchronous hosts](#asynchronous-hosts)).                                                                                      |
| `sourceMap`      | `true`                                    | Produce the source map.                                                                                                                                                                                               |
| `constants`      | none                                      | `#Const` values for conditional compilation.                                                                                                                                                                          |

## Asynchronous hosts

With `async: true` the host's members, the dialogs and the file system may return Promises.
Only the procedures that can reach one of them become `async` functions; the others stay
synchronous and as fast as before. JavaScript that calls an `async` procedure awaits it, and
starts the next macro once the first has finished. A property whose procedure waits becomes the
methods `get_Name()` and `let_Name(value)`. The result still translates back to the same VBA.

<<< @/examples/translate-async.ts

<<< @/examples/translate-async.output.txt [output]

## Safety

Translated code is ordinary JavaScript: it has no sandbox and no capability boundary, and runs
with the rights of whatever runs it. Translating a macro you do not trust and running the result
is running untrusted code; to run untrusted macros, use the compiler (`vba-to-js/compile`), and
see [Sandbox and limits](./sandbox) for what even that does not isolate.

## Next

- [How VBA becomes TypeScript](./translation): modules, classes, types, errors, ByRef and host
  objects, side by side.
- [The helpers](./helpers): what translated code imports.
- [Back to VBA](./reverse): the reverse direction and the round trip.
- [The command line](./cli): translate a folder of exported modules.
