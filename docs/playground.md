---
title: Playground
description: Compile VBA to JavaScript in the browser, see the generated code, run it and compare it with interpreting the same macro.
outline: false
aside: false
editLink: false
---

# Playground

Type VBA (or pick an example) and watch the compiler's JavaScript appear beside it. **Run and
compare** runs the macro in your browser, inside a Web Worker: compiled, then, as a benchmark,
interpreted by vba-interpreter, so you can compare the output and the time each took.

<ClientOnly>
  <JsPlayground />
</ClientOnly>

## What is going on

- The page sends your module to a Worker, which compiles it with `compileToSource` and colours
  the VBA. Problems are listed under the editor.
- **Run and compare** creates a fresh program with `compileProgram` and runs the macro, then,
  for the comparison, does the same with vba-interpreter's `createInterpreter`. Both get the same options, the same limits and the same answers
  to `MsgBox` and `InputBox`.
- **Stop** terminates the Worker. That always works, even for a synchronous loop the page could
  not otherwise interrupt (see [Sandbox and limits](./guide/sandbox#run-untrusted-code-in-a-worker)).
- **Share link** puts your code in the address, after the `#`. Browsers never send that part to
  a server, so a link is the whole program.

The examples are tested: the documentation tests run each one with both executors and check
the output against a recorded copy, so a difference you see between the two is a difference in
your code's behaviour, not in the samples.
