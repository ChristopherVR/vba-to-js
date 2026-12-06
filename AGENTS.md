# AGENTS.md

Guidance for coding agents working in this repository. `CLAUDE.md` only imports this file.

## What this package is

`vba-to-js` compiles VBA source to JavaScript that calls the `vba-interpreter` runtime and the
same host objects, and runs it in a sandbox. It implements the executor contract
(`vba-interpreter/exec`) as `compileProgram`. Read [docs/architecture.md](docs/architecture.md)
before changing anything: it lists the layers, the main classes and where to add a statement.

## Rules

- Clean room: only [MS-VBAL], [MS-OVBA], Microsoft's public VBA language and library reference, and
  observable output of real Office through its documented COM automation. Never disassemble,
  decompile, debug or hook Office or VBE binaries, never decode p-code, never copy code from other
  VBA implementations or name them.
- Layers depend one way only (`src/layers.test.ts` enforces it): `abi`, `ir` <- `rt`, `lower`,
  `emit` <- `load` <- `pipeline` <- `index.ts`. Value operations of `vba-interpreter/runtime` are
  called only from the `rt` glue. Name resolution, typing and diagnostics come from
  `vba-interpreter/semantic`; never build a parallel resolver here. Never import the interpreter.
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
node scripts/link-interpreter.mjs --build   # install vba-interpreter from ../vba-to-js-deps (add --pull)
bun run typecheck
bun run test
bun run build
bun run test:package                        # pack, install the tarball cleanly, run a macro
bun run bench                               # VBA_INTERP=<interpreter src/interp/index.ts> to compare
```

The manifest depends on `vba-interpreter@^0.1.0`. Never commit a `file:` or `link:` range:
`link-interpreter.mjs` is the development override (one `bun install --no-save` against a
checkout, package.json restored), and `release.mjs` and `package-smoke.mjs` refuse local ranges.

## Commits

Conventional Commits, explicit paths. Keep `scratch/` untracked (it is ignored). Nothing in a
tracked file may name another VBA implementation, hold a local absolute path or a secret.

## Releasing

Conventional Commits. A release bumps `package.json`, commits `chore(release): <version>`, and
pushes the tag `v<version>`; `.github/workflows/release.yml` publishes with npm trusted publishing
(OIDC, the GitHub environment `npm`) and provenance, then attaches the tarball to a GitHub release.
Never publish by hand after the first release, and never publish fixtures.

Before the first release vba-interpreter 0.1.0 must be on npm: then run `bun install` to refresh
`bun.lock` from the registry (it records the local checkout until then), switch CI to
`bun install --frozen-lockfile` with `VBA_INTERPRETER_FROM_REGISTRY=1` for `test:package`, and
delete the interpreter checkout steps from `ci.yml`. The release workflow already installs from
npm and fails closed until then.
