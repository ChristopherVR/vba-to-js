---
title: Sandbox and limits
description: Why generated code cannot reach your globals, how runs are bounded, and how to run untrusted documents.
---

# Sandbox and limits

A compiler that evaluates code must make sure the code it evaluates is the code it meant to
write. vba-to-js does that twice, then bounds every run.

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

Each run gets a fresh limit guard with defaults for steps, wall-clock time, call depth, string
length, array size and collection size; `limits` overrides any of them.

<<< @/examples/limits.ts

<<< @/examples/limits.output.txt [output]

- A step or time limit and a cancellation end the run with status `limit` or `cancel`. They are
  never trappable: `On Error Resume Next` cannot keep a runaway macro alive.
- Recursion past `maxCallDepth` raises VBA's error 28, which a macro can trap, as in VBA.
- Steps are counted at procedure entries and loop back-edges, so the same macro counts fewer
  steps than there are statements. Set `maxSteps` with that in mind, or bound runs by
  `maxMillis`.
- The clock, `signal` and `isCancelled` are read at those same checks, at least every few
  milliseconds.

## What this does not isolate

The checks make a macro unable to name a global or reach `Function` through the code it was
compiled to. They are not an isolation boundary: the program runs in the host's realm, reaches
whatever host objects you pass, and a defect in the compiler or the check would run with your
page's or process's rights. A host that runs untrusted documents should run the program in a
Worker or a separate process with only the host objects it needs.

Translated code is ordinary JavaScript: it has no sandbox and no capability boundary, and runs
with the rights of whatever runs it. Translating a macro you do not trust and running the result
is running untrusted code; to run untrusted macros, use the compiler (`vba-to-js/compile`), and
keep the points above in mind.

## What a macro can reach

Only what you hand it: the host objects in `globals`, `globalObject` and `documentObjects`, and
the session. Files, `Environ` and the clock come from the session's
[platform](./files), which grants one folder or one in-memory file system and the variables you
list; without one, file work raises error 445. `Declare`d procedures, `Shell`, `SendKeys` and unknown
`CreateObject` classes are refused with the error VBA would give, unless the platform has a
function for them, and nothing in the runtime
opens a network connection.

## Run untrusted code in a Worker

Compiled code runs in your realm, on your thread. The audit keeps it away from your globals,
but two things still argue for a Worker when the macros come from documents you did not write:

- **A computing macro shares your thread.** Given a `signal`, procedures that loop or recurse
  yield to the event loop now and then, so a Stop button on the same thread can abort them. This
  makes them slower; `yields: false` keeps them synchronous, and `yields: true` does the same
  without a `signal`. Without yielding, a loop holds the thread until a limit ends it. In a
  Worker, the page can also simply terminate the Worker.
- **Defence in depth.** If a bug ever let generated code reach more than the facade, a Worker
  with no network access limits what it could touch.

The program needs nothing but the runtime and your host objects, so the whole thing (compiler,
loader and host model) can live in the Worker and talk to the page with plain messages. The
[playground](../playground) works this way: the page sends the module text, the Worker compiles
and runs it and posts back what it printed, and Stop terminates the Worker.

Next: [what is supported](./compatibility).
