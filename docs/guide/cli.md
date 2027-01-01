---
title: The command line
description: Translate exported VBA modules to TypeScript and back, or compile them to a standalone program, from a terminal.
---

# The command line

The package installs a `vba-to-js` command that runs the translator, the reverse translator and
the compiler on files and folders. Export the modules from the VBA editor (right-click a module,
**Export File**), then:

```sh
npx vba-to-js translate Module1.bas --out macros/   # one module and generated support files
npx vba-to-js translate exported/ --out src/macros  # a folder: one .ts per module, vba-helpers.js
npx vba-to-js reverse src/macros --out vba/         # back to .bas, .cls and .frm files
npx vba-to-js compile exported/ --out build/        # build/program.js, a standalone program
```

`translate --out` writes `vba-helpers.js` and `vba-helpers.d.ts` (both holding only what the
project uses) next to the modules, so the
folder runs with nothing installed ([run the translation](./translate#run-the-translation));
A standalone module with no imports can also be printed to standard output. When the translation
needs support files, use `--out`. To print one module that intentionally depends on the installed
package, opt into `--import-helpers`. `compile` writes the
program [`compileToModule`](./running#a-standalone-program) produces. An Excel, Word or PowerPoint
macro usually needs `--global-object`, because it names members of its application directly.
Without it, such a name is reported as not defined, as a misspelled one is.

A folder is read as one project, so calls, types and ByRef arguments across its modules are known
(as with [`translateModules`](./translate#a-whole-project)). Folders are searched recursively for
`.bas`, `.cls` and `.frm` files (for `reverse`: `.ts` files, or `.js` files in a folder without any),
skipping `node_modules` and hidden folders.

The module of a sheet, a workbook or a document (`Sheet1.cls`, `ThisWorkbook.cls`) is known by the
attributes the editor exports: it has `VB_PredeclaredId` and `VB_Exposed` both `True`. Its `Me` is the
sheet or workbook itself, which a compiled program is given as `documentObjects`.

## Options

This is the text `vba-to-js help` prints:

<<< @/_generated/cli-usage.txt{txt}

## Output and exit codes

Each diagnostic is printed to standard error as `module:line:column: severity code: message`, so
editors and CI logs can link to it. The exit code is

- `0` when everything translated (warnings may still be printed);
- `1` when a module has an error diagnostic (the files are still written);
- `2` for a command line that cannot be run, such as an unknown option or several modules
  without `--out`.

## Writing files

`--out` is created when it does not exist. The command refuses to write through a link that is
already in the folder, and writes each file to a fresh temporary file that is then renamed into
place, so a failed run never leaves half a file.

## Character sets

The VBA editor exports and imports modules in the code page of Windows, not UTF-8. The command reads
a file that is not valid UTF-8 in that code page, and writes VBA in it. That is 1252 unless you give
another with `--code-page`, such as 1250 for Central Europe, 1251 for Cyrillic or 932 for Japanese.

Text in TypeScript may have any character: one that a module may not hold is written as
`ChrW(8594)`, or the whole text with `TsSupport.Unescape`. In a comment it becomes the letter without
its accent or a question mark. When a VBA module that is translated back has a character that is not
in the code page, the command writes UTF-8 and prints a warning, because the VBA editor would import
such a file with the wrong characters.
