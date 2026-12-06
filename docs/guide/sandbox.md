---
title: Sandbox and limits
description: Why generated code cannot reach your globals, how runs are bounded, and how to run untrusted documents.
---

# Sandbox and limits

A compiler that evaluates code must make sure the code it evaluates is the code it meant to
write. vba-to-js does that twice, then bounds every run the way vba-interpreter does.

## Two independent checks

1. **The emitter writes only what it knows.** Every VBA name is mangled, every property it writes
   is on an allow-list, and every runtime call is a member of the frozen facade `$`. Anything
   else is refused with a compile diagnostic, never emitted.
2. **The audit reads it again.** Before loading, `SandboxValidator` parses the text with a real
   JavaScript parser and walks the tree. It accepts only the node kinds the emitter writes (no
   `new`, `this`, `class`, templates, regular expressions, object literals, computed member
   access, `var`, `with` or imports), every identifier must resolve to `$` or a declaration in
   the text, and every property must be on the allow-list.

Only then does `SandboxLoader` evaluate the text, as a strict-mode function whose single
parameter is the facade. It is the one evaluation point in the package.

<<< @/examples/sandbox-audit.ts

<<< @/examples/sandbox-audit.output.txt [output]

The macro's `constructor` and `eval` are ordinary variables, and `globalThis` and `process` are
just undeclared VBA names (Empty), because no VBA name can become a JavaScript global. The three
hand-written attempts never reach evaluation.

## Limits and cancellation

Each run gets a fresh limit guard from vba-interpreter's executor contract, the same one the
interpreter uses, with the same defaults (`DEFAULT_EXEC_LIMITS`): steps, wall-clock time, call
depth, string length, array size and collection size.

<<< @/examples/limits.ts

<<< @/examples/limits.output.txt [output]

- A step or time limit and a cancellation end the run with status `limit` or `cancel`. They are
  never trappable: `On Error Resume Next` cannot keep a runaway macro alive.
- Recursion past `maxCallDepth` raises VBA's error 28, which a macro can trap, as in VBA.
- Steps are counted at procedure entries and loop back-edges, so the same macro counts fewer
  steps compiled than interpreted (the interpreter counts statements). Set `maxSteps` with that
  in mind, or bound runs by `maxMillis`.
- The clock, `signal` and `isCancelled` are read at those same checks, at least every few
  milliseconds.

## Run untrusted code in a Worker

Compiled code runs in your realm, on your thread. The audit keeps it away from your globals,
but two things still argue for a Worker when the macros come from documents you did not write:

- **A synchronous loop holds the thread.** A procedure that never waits on a host never yields,
  so a timer or a Stop button on the same thread cannot run until the limit ends it. In a Worker,
  the page can set a shared `isCancelled` flag or simply terminate the Worker.
- **Defence in depth.** If a bug ever let generated code reach more than the facade, a Worker
  with no network access limits what it could touch.

The program needs nothing but the runtime and your host objects, so the whole thing (compiler,
loader and host model) can live in the Worker and talk to the page with plain messages. The
[playground](../playground) works this way, and vba-interpreter's guide has a
[complete Worker protocol](https://christophervr.github.io/vba-interpreter/guide/security#running-in-a-worker)
that works unchanged with `compileProgram`.

Next: [what is supported](./compatibility).
