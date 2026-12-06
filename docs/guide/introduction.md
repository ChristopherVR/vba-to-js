---
title: What it is
description: vba-to-js compiles VBA to sandboxed JavaScript and translates VBA to TypeScript, on top of vba-interpreter.
---

# What it is

vba-to-js turns Visual Basic for Applications code into JavaScript. It has two jobs: the
**compiler** runs VBA macros fast, inside a sandbox, and the **translator** turns VBA into
TypeScript a person can read and keep.

It is the sibling of [vba-interpreter](https://christophervr.github.io/vba-interpreter/), which
reads VBA and runs it by walking its syntax tree. vba-to-js reuses that library's front end and
runtime instead of reimplementing them, so both packages agree on what VBA code means.

<PipelineDiagram />

## The compiler: run VBA fast

`compileProgram(options)` takes the same options as vba-interpreter's `createInterpreter` and
returns the same `VbaProgram`: list its macros, `run` one, fire events, read the diagnostics.
Inside, each VBA procedure has become a JavaScript function that calls the vba-interpreter
runtime for VBA's values, operators and library. The JavaScript engine compiles those functions
to machine code, so loops and recursion run several times faster than in the interpreter
([measured](./choosing)).

- **Same behaviour.** Both executors pass the same conformance corpus, cases whose expected
  output was captured from real Excel.
- **Bounded.** The generated code counts steps and checks the clock and call depth, so a runaway
  macro ends with a `limit` result rather than hanging your process.
- **Sandboxed.** The generated text is parsed and audited before it is loaded, and it can reach
  nothing but the runtime object it is given: not `globalThis`, `eval`, `fetch` or a prototype.

`compileToSource(options)` stops before running and gives you the JavaScript text, for a "view
generated code" feature or to inspect what the compiler did.

## The translator: keep it as TypeScript

The second job is translation: VBA in, readable TypeScript out, keeping the VBA names and types,
with a small helpers module (`vba-to-js/helpers`) for the parts of VBA that JavaScript does not
have, such as `Format`, `Err`, ByRef arguments and arrays with any lower bound. A reverse
direction takes the TypeScript back to VBA.

::: info Being built
The helpers module is published and documented in the [API reference](/api/helpers/); the
translator and the reverse translator are being finished. This guide gains their pages when they
land.
:::

## What it does not do

- It does not parse VBA or define its library itself: that is vba-interpreter. A VBA feature
  vba-interpreter does not support, vba-to-js does not support either.
- It does not touch files, the network or the registry. Statements that would (file I/O,
  `Declare`, `Shell`, `CreateObject` of anything but what your host provides) raise the VBA error
  a user would recognise.
- Compiled code runs in your realm. The audit and the facade keep it away from your globals, but
  a host that runs untrusted documents should still run programs in a Worker; see
  [Sandbox and limits](./sandbox).

Next: [compile and run a macro](./getting-started).
