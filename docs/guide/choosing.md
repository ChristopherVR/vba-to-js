---
title: Compiled or interpreted?
description: When compiling a macro pays off compared with interpreting it, with measured figures.
---

# Compiled or interpreted?

vba-interpreter and vba-to-js run the same VBA with the same results, behind the same
`VbaProgram` contract. The difference is where the time goes: the interpreter starts at once and
walks the syntax tree on every run, the compiler spends a few milliseconds generating JavaScript
and then lets the JavaScript engine run it.

<<< @/examples/same-contract.ts

<<< @/examples/same-contract.output.txt [output]

## Measured

The benchmark in the repository (`bench/`) runs the same macros through both. Warm runs (best of
five after a first run), in milliseconds, measured on 2026-12-06 with Bun 1.4.2 on Windows; your
figures will differ, the proportions much less:

| Macro                                 | Compiled | Interpreted | Ratio |
| ------------------------------------- | -------: | ----------: | ----: |
| Recursive `fib(24)`                   |      0.9 |        93.8 | ~100x |
| Bubble sort of 1,500 Variants         |     79.2 |       454.8 |  5.7x |
| Nested loops over a 300 x 300 array   |     13.0 |        46.4 |  3.6x |
| String concatenation loop (100k)      |     18.5 |        56.1 |  3.0x |
| Creating 100k objects                 |     32.5 |        78.4 |  2.4x |
| Host member calls, synchronous (100k) |     14.1 |        20.8 |  1.5x |
| Host member calls, async host (100k)  |     64.9 |       106.5 |  1.6x |

Compiling those modules took 1 to 16 ms each. Run `VBA_INTERP=<path to vba-interpreter's
src/interp/index.ts> bun run bench` to measure on your machine, or compare both on your own code
in the [playground](../playground).

Tight loops and recursion over typed variables gain the most, because they compile to plain
JavaScript arithmetic. Code that spends its time in your host objects, in strings or in
Variants gains less, because that work happens in the shared runtime or in your code either way.

This sample is one of the playground's; both executors print the same line:

<div class="pair">

<<< @/examples/vba/primes.bas [primes.bas]

<<< @/examples/vba/primes.output.txt [what it prints]

</div>

## Host calls and async

Your host members may return Promises. The interpreter handles that everywhere; the compiler
makes a procedure `async` only when it can reach such a call, and settles a result without a
microtask when the host answers synchronously. A host that answers synchronously therefore
costs little in either executor (the sync row above), and an async host costs both a turn of the
event loop per call.

## Which one to use

| You want to...                                         | Use                                                                                     |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Run a macro once, or many small macros, as they arrive | The interpreter: nothing to generate, smallest start.                                   |
| Run the same program many times, or heavy loops        | The compiler.                                                                           |
| Show users what their macro does as code               | The compiler's `compileToSource`.                                                       |
| Keep the code as maintainable TypeScript               | The translator (see [What it is](./introduction#the-translator-keep-it-as-typescript)). |
| Step through a macro                                   | Either: `compileProgram` takes [a debugger](./running#interactive-debugging) too.       |
| Inspect a macro's syntax tree at run time              | The interpreter.                                                                        |
| The smallest dependency                                | The interpreter: the compiler needs it plus a JavaScript parser for the audit.          |

Because both implement the same contract, you can also decide per document: interpret first,
and compile the programs that turn out to run often.

Next: [running compiled programs](./running).
