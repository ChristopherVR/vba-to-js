# vba-to-js

Compiles VBA modules to JavaScript that runs on the `vba-interpreter` runtime. It is the second
executor behind the shared executor contract (`vba-interpreter/exec`): `compileProgram(options)`
returns a `VbaProgram` exactly like the interpreter's `createInterpreter`, so a host can swap them.
`compileToSource(options)` returns the generated JavaScript (for a "view generated code" feature
or to run VBA logic outside Office).

```ts
import { compileProgram } from 'vba-to-js';

const program = compileProgram({
	modules: [
		{ name: 'Module1', kind: 'standard', source: 'Sub Hello()\n  Debug.Print "hi"\nEnd Sub' },
	],
	session: { debug: { print: (line) => console.log(line) } },
	limits: { maxMillis: 5_000 },
});
const result = await program.run('Hello'); // { status: 'completed', ok: true, ... }
```

Generated code is audited and evaluated in one place only, with nothing but the runtime object in
scope, and carries step, time and call-depth checks. It still runs in the host's realm: a host
that runs untrusted documents should run the program in a Worker (see the sandbox section of the
architecture notes).

See [docs/architecture.md](docs/architecture.md) for the layers and the pipeline.

## Dependency on vba-interpreter

`vba-interpreter` supplies the parser (`/lang`), the semantic model (`/semantic`), the runtime
(`/runtime`) and the executor contract (`/exec`). This package never imports the interpreter
itself. A host passes host objects built with the same `vba-interpreter/runtime`.

It depends on `vba-interpreter@^0.1.1` from npm. To work against an unreleased interpreter
change, link a local checkout in its place (this changes no tracked file; `bun install --force`
goes back to the registry package):

```bash
git clone https://github.com/ChristopherVR/vba-interpreter.git ../vba-to-js-deps/vba-interpreter
node scripts/link-interpreter.mjs --build   # builds the checkout, installs it, restores package.json
```

The conformance suite reads the corpus (cases captured from real Excel) from that checkout, since
the corpus is not in the interpreter's package; without a checkout it is skipped.

## Commands

```bash
bun install
bun run typecheck
bun run test
bun run build
bun run test:package   # pack, install in a clean folder, run a macro
bun run bench
```

## License

Apache-2.0. See [LICENSE](LICENSE).
