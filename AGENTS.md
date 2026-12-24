# AGENTS.md

Guidance for coding agents working in this repository. `CLAUDE.md` only imports this file.

## What this package is

`vba-to-js` has two back ends over one front end (vba-interpreter's parser and binder):

- the **compiler** (`src/compile`): VBA to fast, sandboxed JavaScript that runs on the VBA
  runtime, implementing the executor contract (`vba-interpreter/exec`) as `compileProgram`, or
  written out as one standalone module (`compileToModule`);
- the **translator** (`src/translate`, `src/reverse`): VBA to readable TypeScript and back, with
  `src/helpers` the small library translated code uses.

Users never install or import vba-interpreter: it is bundled into standalone output at build time
(`scripts/build-standalone.mjs`), the host API is re-exported from `vba-to-js/host` and the
platforms from `vba-to-js/browser` and `vba-to-js/node` (only the latter may touch `node:`). Read
[docs/architecture.md](docs/architecture.md) before changing anything: it lists the layers, the
main classes and where to add a statement; [docs/translation.md](docs/translation.md) covers the
translator.

## Rules

- Clean room: only [MS-VBAL], [MS-OVBA], Microsoft's public VBA language and library reference, and
  observable output of real Office through its documented COM automation. Never disassemble,
  decompile, debug or hook Office or VBE binaries, never decode p-code, never copy code from other
  VBA implementations or name them.
- Layers depend one way only (`src/layers.test.ts` enforces it). In the compiler
  (`src/compile/`): `abi`, `ir` <- `rt`, `lower`, `emit` <- `load` <- `run` <- `pipeline` <-
  `index.ts`. `src/order` (which calls run ahead of a statement) serves `lower` and `translate` and
  imports neither. The translator: `bridge` <- `front`, `helpers`; `ts`, `standalone` <- `translate`;
  `bridge`, `front` <- `reverse`; `cli` on top. `host`, `browser` and `node` re-export the
  interpreter's host API and platforms; `run` and `helpers` may import `browser`, nothing
  imports `node`. Value operations of `vba-interpreter/runtime` are called only from the `rt`
  glue. Name resolution, typing and diagnostics come from `vba-interpreter/semantic`; never build
  a parallel resolver here. Never import the interpreter.
- Generated code is evaluated only by `SandboxLoader`, after `SandboxValidator` has checked that it
  references nothing but the injected runtime object and its own declared names. Never evaluate
  text any other way, never add a global identifier to the emitter, and never let a VBA name reach
  the output except through `NameMangler`.
- All source is untrusted: generated code carries step, time and call-depth checks
  (`LimitInstrumenter`), allocations go through the runtime's limits, and failures are typed VBA
  errors, never hangs. Unsupported behaviour raises the VBA error a user would recognise.
- TypeScript strict (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`), extensionless
  relative imports, tests next to the code, modules under ~300 lines, classes for anything with
  state, no em-dashes (U+2014).

## Commands

```bash
bun install
bun run typecheck
bun run test
bun run build
bun run test:package   # pack, install the tarball cleanly, run a macro
bun run bench          # VBA_INTERP=<interpreter src/interp/index.ts> to compare
bun run generate       # rebuild src/standalone/*.generated.ts (typecheck, test and build do it)
# under Node: bun build bench/run.ts --target node --outfile scratch/bench.mjs, then node it
```

The manifest pins an exact `vba-interpreter` version from npm. Never commit a `file:` or `link:`
range. To work against an unreleased interpreter, `node scripts/link-interpreter.mjs [dir]
--build [--pull]` links a checkout (default `../vba-to-js-deps/vba-interpreter`) with one
`bun install --no-save` and restores package.json; `bun install --force` goes back. Set
`VBA_INTERPRETER_DIR` to that checkout for `test:package` to install its tarball too. In CI, run
the workflow by hand with `interpreter_ref` (for example `main`) for the same checks. Anything
newer than the released interpreter waits for its next release before it can land here.

The conformance corpus ships in vba-interpreter's source tree, not its package: the suites read it
from `VBA_INTERPRETER_DIR` or `../vba-to-js-deps/vba-interpreter` and are skipped without one. CI
checks out the tag of the installed version for it:

```bash
git clone https://github.com/ChristopherVR/vba-interpreter.git ../vba-to-js-deps/vba-interpreter
```

Known gaps are listed with their reasons and may only shrink: `src/compile/pipeline/
conformance-known.json` (compiler), `src/translate/semantic-known.json` (translated TypeScript
against Excel) and `src/reverse/roundtrip-known.json` (VBA to TypeScript to VBA). Fix a new
failure rather than recording it; delete the entry in the commit that closes a gap.

## Commits

Conventional Commits, explicit paths. Keep `scratch/` untracked (it is ignored). Nothing in a
tracked file may name another VBA implementation, hold a local absolute path or a secret.

## Releasing

Conventional Commits. A release bumps `package.json`, commits `chore(release): <version>`, and
pushes the tag `v<version>`; `.github/workflows/release.yml` publishes with npm trusted publishing
(OIDC, the GitHub environment `npm`) and provenance, then attaches the tarball to a GitHub release.
Never publish by hand after the first release, and never publish fixtures.
