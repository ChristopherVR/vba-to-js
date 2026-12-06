---
title: Compile and run a macro
description: Install vba-to-js, compile a VBA module and run a macro in a few lines.
---

# Compile and run a macro

This page compiles a small module and runs it. It takes two minutes and assumes you know some
TypeScript; no Office installation is needed.

## Install

vba-to-js needs vba-interpreter at run time (its parser, binder and runtime), and your host
objects are built with vba-interpreter's runtime too, so install both:

```sh
npm install vba-to-js vba-interpreter
```

Both are ES modules for Node 22 or later, Bun and browsers.

## Compile and run

`compileProgram` takes your modules, compiles them and returns a program. `run` executes one
procedure by name and resolves with a result; it never throws for a VBA error.

<<< @/examples/quick-compile.ts

<<< @/examples/quick-compile.output.txt [output]

What happened:

1. `compileProgram` parsed and bound the module with vba-interpreter, generated JavaScript for
   `Fib` and `Main`, audited it and loaded it. A module with compile errors still loads: its
   procedures report `canRun: false` and the others run.
2. `run('Main')` ran the macro. `Debug.Print` went to the `session.debug.print` you passed.
3. `run('Fib', [vLng(30)])` called a Function with an argument and returned its result as a
   runtime `Value` (`vt: 3` is VBA's `vbLong`).
4. `limits` bounded the run: `maxMillis` caps its time, and there are defaults for steps, call
   depth and memory even when you pass nothing.

::: tip The same code runs on the interpreter
Replace `compileProgram` with `createInterpreter` from `vba-interpreter` and the example prints
the same thing. Everything vba-interpreter's guide says about
[host objects](https://christophervr.github.io/vba-interpreter/guide/host-objects),
[sessions](https://christophervr.github.io/vba-interpreter/guide/session) and
[results](https://christophervr.github.io/vba-interpreter/guide/running) applies here.
:::

## Next

- [Interpreter or compiler?](./choosing): when compiling pays off.
- [Running compiled programs](./running): your objects, results and errors.
- [The playground](../playground): compile in the browser and see the JavaScript.
