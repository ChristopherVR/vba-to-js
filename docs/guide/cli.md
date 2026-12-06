---
title: The command line
description: Translate exported VBA modules to TypeScript, and TypeScript back to VBA, from a terminal.
---

# The command line

The package installs a `vba-to-js` command that runs the translator and the reverse translator on
files and folders. Export the modules from the VBA editor (right-click a module, **Export File**),
then:

```sh
npx vba-to-js translate Module1.bas                 # one module, printed
npx vba-to-js translate exported/ --out src/macros  # a folder, one .ts per module
npx vba-to-js reverse src/macros --out vba/         # back to .bas and .cls files
```

A folder is read as one project, so calls, types and ByRef arguments across its modules are known
(as with [`translateModules`](./translate#a-whole-project)). Folders are searched recursively for
`.bas` and `.cls` files (or `.ts` files for `reverse`), skipping `node_modules` and hidden folders.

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

## Character sets

The VBA editor exports and imports modules in the Windows ANSI code page, not UTF-8. The command
reads a file that is not valid UTF-8 as Latin-1, and writes VBA as Latin-1 when every character
fits. When one does not, it writes UTF-8 and prints a warning, because the VBA editor would
import such a file with the wrong characters.
