---
title: The generated code
description: What compileToSource returns, how VBA becomes JavaScript, and what line tracking costs.
---

# The generated code

`compileToSource(options)` runs the compiler without loading anything and returns the
JavaScript, the diagnostics and the procedure list. Use it to show users what their macro became,
to debug the compiler, or to measure the size of the output.

<<< @/examples/compile-to-source.ts

<<< @/examples/compile-to-source.output.txt [output]

## Reading the output

The whole program is the body of one function whose only parameter is `$`, the frozen runtime
object. Everything the code needs comes from there or from its own declarations:

- **Names are mangled.** A VBA variable `n` becomes `a_n` (a parameter) or `v_n`, a procedure
  becomes `p_<module>_<name>_<kind>`, and names the compiler adds start with `$` or `x_`. No VBA
  name reaches JavaScript as written, so a variable called `constructor` or `eval` is just a
  variable.
- **Typed values stay plain.** A `Long`, `Integer`, `Double`, `String` or `Boolean` variable is
  a plain JavaScript number, string or boolean; arithmetic goes through checks such as `$.ckLng`
  that raise VBA's overflow error 6 where VBA would. Variants, arrays, objects and records use the
  runtime's `Value` model and its operators.
- **The guard.** `const $g = $c.g` is the current run's limit guard: `$g.enter()` and the depth
  bookkeeping bound recursion, and `$g.step()` at every procedure entry and loop back-edge counts
  steps and, every few milliseconds, checks the clock and cancellation.
- **Async only where needed.** A procedure becomes an `async function` only if it can reach a
  call that may wait (a host member, `MsgBox`, a late-bound call). The rest stay synchronous.
- **Control flow.** Procedures without `GoTo`, `GoSub`, `On Error` or `Resume` use ordinary
  `if`, `while` and `break`; the others are numbered instructions in a dispatch loop, which is
  how `Resume Next` and jumps into blocks work.

The [architecture notes](../architecture) describe each step in detail.

## Line tracking

By default each statement records its index in a line table before it runs, so an untrapped
error can say which module, procedure and line raised it. `lineInfo: false` drops that store:
the code is about 8% smaller and tight loops run up to 30% faster, but errors no longer say where
they happened.

<<< @/examples/line-info.ts

<<< @/examples/line-info.output.txt [output]

Keep it on while macros are being written and debugged; turn it off for trusted code where speed
matters more than error locations.

Next: [sandbox and limits](./sandbox).
