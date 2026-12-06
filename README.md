# vba-to-js

Compiles VBA modules to JavaScript that runs on the `vba-interpreter` runtime. It is the second
executor behind the shared executor contract (`vba-interpreter/exec`): `compileProgram(options)`
returns a `VbaProgram` exactly like the interpreter's `createInterpreter`, so a host can swap them.
`compileToSource(options)` returns the generated JavaScript (for a "view generated code" feature
or to run VBA logic outside Office). Private while the approach is evaluated.

See [docs/architecture.md](docs/architecture.md) for the layers and the pipeline.

## Dependency on vba-interpreter

`vba-interpreter` supplies the parser (`/lang`), the semantic model, the runtime (`/runtime`) and
the executor contract (`/exec`). This package never imports the interpreter itself.

During the VBA program's wave 2 the dependency is a `file:` link to a local clone of the
`vba-interpreter` branch that holds the contract (`../vba-to-js-deps/vba-interpreter`, refreshed
with `node scripts/refresh-interpreter.mjs`, which uses committed code only). Once that branch
lands it points at `file:../vba-interpreter`, and once `vba-interpreter` is published to npm it
becomes a normal semver range.

## Commands

```bash
bun install
bun run typecheck
bun run test
bun run build
bun run bench
```
