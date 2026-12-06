---
title: What it is
description: vba-to-js translates VBA to readable TypeScript and compiles VBA macros to fast, sandboxed JavaScript.
---

# What it is

vba-to-js turns Visual Basic for Applications code into JavaScript, in two ways: the
**translator** turns VBA into TypeScript a person can read and keep, and the **compiler** runs
VBA macros fast, inside a sandbox.

Both read VBA with the same parser and VBA rules as
[vba-interpreter](https://christophervr.github.io/vba-interpreter/), so the two libraries agree
on what a macro means and how it behaves.

<PipelineDiagram />

## The translator: keep it as TypeScript

VBA in, readable TypeScript out, keeping the VBA names and types. The parts of VBA that
JavaScript does not have, such as `Format`, `Err`, ByRef arguments and arrays with any lower
bound, come from a small helpers library (`vba-to-js/helpers`). The translated file can carry
the helpers it uses, so it is plain TypeScript that runs in any JavaScript engine with no
package. A reverse direction takes the TypeScript back to VBA.

::: info Being built
The helpers are published and documented in the [API reference](/api/helpers/); the translator
and the reverse translator are being finished. This guide gains their pages when they land.
:::

## The compiler: run VBA fast

`compileProgram(options)` compiles your modules and returns a program: list its macros, `run`
one, fire events, read the diagnostics. Each VBA procedure becomes a JavaScript function, which
the JavaScript engine compiles to machine code, so loops and recursion run several times faster
than interpreting the same macro ([measured](./choosing)).

- **Behaves like VBA.** The compiler passes a conformance corpus whose expected output was
  captured from real Excel.
- **Bounded.** The generated code counts steps and checks the clock and call depth, so a runaway
  macro ends with a `limit` result rather than hanging your process.
- **Sandboxed.** The generated text is parsed and audited before it is loaded, and it can reach
  nothing but the runtime object it is given: not `globalThis`, `eval`, `fetch` or a prototype.

`compileToSource(options)` stops before running and gives you the JavaScript text, for a "view
generated code" feature or to inspect what the compiler did.

## What it does not do

- It does not touch files, the network or the registry. Statements that would (file I/O,
  `Declare`, `Shell`, `CreateObject`) raise the VBA error a user would recognise.
- It does not run outside VBA's rules: a construct the shared parser does not support is a
  compile error in both libraries.
- Compiled code runs in your realm. The audit keeps it away from your globals, but a host that
  runs untrusted documents should still run programs in a Worker; see
  [Sandbox and limits](./sandbox).

Next: [compile and run a macro](./getting-started).
