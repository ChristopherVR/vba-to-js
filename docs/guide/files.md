---
title: Files and the platform
description: How a compiled macro reaches files, Environ and the clock, only through the platform you give it.
---

# Files and the platform

A compiled program reaches files, `Environ`, the clock and `CreateObject` only through the
**platform** its session is given (`session.platform`). Without one, file statements and file
functions raise error 445 ("not supported in this environment") and `Environ` returns nothing.
A platform grants only what its options say, so a macro sees one folder or one in-memory file
system, never the whole machine.

| Entry               | Gives                                                                           | Runs in                             |
| ------------------- | ------------------------------------------------------------------------------- | ----------------------------------- |
| `vba-to-js/browser` | `browserPlatform`, `MemoryFileSystem`, `OpfsFileSystem`, `environFrom`          | Any engine: browsers, Workers, Node |
| `vba-to-js/node`    | `nodePlatform`, `NodeFileSystem`, `environFrom`                                 | Node (it imports `node:fs`)         |
| `vba-to-js/host`    | The types to build your own: `VbaPlatform`, `VbaFileSystem`, `VbaFilePath`, ... | Anywhere                            |

A module written by `compileToModule` exports `browserPlatform`, `MemoryFileSystem`,
`OpfsFileSystem` and `environFrom` from the runtime it carries, so a page that runs one can give
it files with nothing installed.

## Files in memory

`MemoryFileSystem` keeps the files in the page. Give it the starting files, run the macro, then
read back what it wrote:

<<< @/examples/files-memory.ts

<<< @/examples/files-memory.output.txt [output]

It is writable unless `writable: false` is set, and bounded by `maxTotalBytes` and
`maxEntries`. In a browser, `OpfsFileSystem` stores the files in the origin private file system
instead (`navigator.storage.getDirectory()`), so they survive a reload.

## A folder on disk

`nodePlatform` gives the macro one folder (`root`). Paths are resolved inside it, so `..` and
absolute paths elsewhere fail as a missing path would; it is read-only unless `write` is set, and
`Environ` sees only the variables listed in `env`:

<<< @/examples/files-node.ts

<<< @/examples/files-node.output.txt [output]

The last `Open` names a file outside the folder, so the run ends with error 76, "Path not found",
which the macro could trap like any other file error.

## What a run does with open files

- File statements (`Open`, `Print #`, `Write #`, `Input #`, `Line Input #`, `Get`, `Put`,
  `Seek`, `Close`, ...) and file functions (`Dir`, `Kill`, `FileLen`, `FileCopy`, `MkDir`,
  `EOF`, `LOF`, ...) all go through the platform's file system. A file system may answer
  synchronously (`MemoryFileSystem`) or with promises (`NodeFileSystem`, `OpfsFileSystem`); the
  program waits for it either way.
- Files the macro leaves open are written back when the run ends, and after each host callback
  (an event fired with `fireEvent`), so the host sees what was written even before `Close`.
- `End` closes every open file, as in VBA. `dispose` stops file work and writes back what is
  open.
- File work counts against the run's [limits](./sandbox#limits-and-cancellation): a long file
  operation sees the time limit and cancellation like any other statement.

## What else the platform holds

| Option    | `browserPlatform`                                    | `nodePlatform`                                           |
| --------- | ---------------------------------------------------- | -------------------------------------------------------- |
| Files     | `files`: a file system or `MemoryFileSystem` options | `root`, `write`, `limits`, `maxTotalBytes`, `maxEntries` |
| `Environ` | `env`: the variables, by name                        | `env`: the names to pass through, or `'all'`             |
| Clock     | `clock` for `Now`, `Date`, `Time`, `Timer`           | `clock`                                                  |
| Objects   | `objects`: extra `CreateObject` classes by ProgID    | `objects`                                                |

`CreateObject` makes `Scripting.Dictionary`, `VBScript.RegExp` and `Scripting.FileSystemObject`
(whose file members use the platform's files) without any option. Any other class raises error
429 unless `objects` adds it.

## Translated code

Translated TypeScript calls the file functions (`Dir`, `Kill`, `FileLen`, ...) over the platform
given to `configureHelpers`. File statements (`Open`, `Print #`, `Get`) become calls of
`VbaFiles` over the same platform. Code translated without options needs one that answers
synchronously, a `MemoryFileSystem`; translate with
[`async: true`](./translate#asynchronous-hosts) for `NodeFileSystem`, `OpfsFileSystem` or your own.
See [How VBA becomes TypeScript](./translation).

Next: [the generated code](./generated-code).
