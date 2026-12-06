---
title: Compile and run a macro
description: Install vba-to-js, compile a VBA module and run a macro in a few lines.
---

# Compile and run a macro

This page compiles a small module and runs it. It takes two minutes and assumes you know some
TypeScript; no Office installation is needed.

## Install

```sh
npm install vba-to-js
```

It is an ES module for Node 22 or later, Bun and browsers.

## Compile and run

`compileProgram` takes your modules, compiles them and returns a program. `run` executes one
procedure by name and resolves with a result; it never throws for a VBA error.

<<< @/examples/quick-compile.ts

<<< @/examples/quick-compile.output.txt [output]

What happened:

1. `compileProgram` parsed and checked the module, generated JavaScript for `Fib` and `Main`,
   audited it and loaded it. A module with compile errors still loads: its
   procedures report `canRun: false` and the others run.
2. `run('Main')` ran the macro. `Debug.Print` went to the `session.debug.print` you passed.
3. `limits` bounded the run: `maxMillis` caps its time, and there are defaults for steps, call
   depth and memory even when you pass nothing.

`run` also calls a Function with arguments and returns its result; see
[Running compiled programs](./running).

## Next

- [Running compiled programs](./running): your objects, results and errors.
- [Compiled or interpreted?](./choosing): when compiling pays off.
- [The playground](../playground): compile in the browser and see the JavaScript.
