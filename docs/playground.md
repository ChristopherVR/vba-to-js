---
title: Playground
description: Translate VBA to TypeScript and back, compile it to JavaScript and run it, in the browser.
outline: false
aside: false
editLink: false
---

# Playground

Type VBA (or pick an example) and watch its TypeScript translation appear beside it; the tabs
also show that TypeScript written back as VBA, and the JavaScript the compiler generates.
**Run and compare** runs the macro in your browser, inside a Web Worker: compiled, then, as a
benchmark, interpreted by vba-interpreter, so you can compare the output and the time each
took.

<ClientOnly>
  <JsPlayground />
</ClientOnly>

## What is going on

- The page sends your module to a Worker, which translates it with `translateModule`, writes the
  result back with `reverseModule`, compiles it with `compileToSource` and colours the VBA.
  Compile problems are listed under the editor, translation problems under the tab that has them.
- **Run and compare** creates a fresh program with `compileProgram` and runs the macro, then,
  for the comparison, does the same with vba-interpreter's `createInterpreter`. Both get the
  same options, the same limits and the same answers to `MsgBox` and `InputBox`.
- **Stop** terminates the Worker. That always works, even for a synchronous loop the page could
  not otherwise interrupt (see [Sandbox and limits](./guide/sandbox#run-untrusted-code-in-a-worker)).
- **Share link** puts your code in the address, after the `#`. Browsers never send that part to
  a server, so a link is the whole program.

The examples are tested: the documentation tests translate each one both ways, run it with both
executors and check the output against a recorded copy, so a difference you see between the two is a difference in
your code's behaviour, not in the samples.
