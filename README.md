# vba-to-js

[![npm](https://img.shields.io/npm/v/vba-to-js)](https://www.npmjs.com/package/vba-to-js)
[![CI](https://github.com/ChristopherVR/vba-to-js/actions/workflows/ci.yml/badge.svg)](https://github.com/ChristopherVR/vba-to-js/actions/workflows/ci.yml)
[![Docs](https://github.com/ChristopherVR/vba-to-js/actions/workflows/docs.yml/badge.svg)](https://christophervr.github.io/vba-to-js/)

Compile VBA macros to sandboxed JavaScript that runs fast on the
[vba-interpreter](https://github.com/ChristopherVR/vba-interpreter) runtime, and translate VBA to
TypeScript you can read and keep.

**[Documentation](https://christophervr.github.io/vba-to-js/)** | [Compile a macro](https://christophervr.github.io/vba-to-js/guide/getting-started) |
[Playground](https://christophervr.github.io/vba-to-js/playground) | [API reference](https://christophervr.github.io/vba-to-js/api/)

## Install

```sh
npm install vba-to-js vba-interpreter
```

Node 22 or later, Bun and modern browsers. ESM, TypeScript types included. vba-interpreter
supplies the parser, the binder and the runtime, and your host objects are built with it.

## 30-second example

```ts
import { vLng } from 'vba-interpreter/runtime';
import { compileProgram } from 'vba-to-js';

const output: string[] = [];
const program = compileProgram({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: [
				'Function Fib(ByVal n As Long) As Long',
				'    If n < 2 Then Fib = n Else Fib = Fib(n - 1) + Fib(n - 2)',
				'End Function',
				'',
				'Sub Main()',
				'    Debug.Print "Fib(25) ="; Fib(25)',
				'End Sub',
			].join('\r\n'),
		},
	],
	session: { debug: { print: (line) => output.push(line) } },
	limits: { maxMillis: 5_000 },
});

const result = await program.run('Main');
console.log(result.status, output);
// A Function's result comes back as a runtime Value.
const fib = await program.run('Fib', [vLng(30)]);
console.log(fib.status, fib.value);
program.dispose();
```

It prints `completed ["Fib(25) = 75025 "]`, then the Function's result as a runtime `Value`.

## What you get

| Job                         | API                                     | What it is for                                                                                                     |
| --------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Compile and run             | `compileProgram` (`vba-to-js/compile`)  | The same `VbaProgram` as vba-interpreter's `createInterpreter`, several times faster on loops and recursion.       |
| See the generated code      | `compileToSource`                       | The JavaScript, diagnostics and procedure list, without running anything.                                          |
| Translate to TypeScript     | `vba-to-js/helpers` (the translator is being built) | VBA's library and semantics for TypeScript translated from VBA: `Len`, `Format`, `Err`, `Collection` and more. |

- **Same behaviour as the interpreter.** Both pass vba-interpreter's conformance corpus, captured
  from real Excel ([what is supported](https://christophervr.github.io/vba-to-js/guide/compatibility)).
- **Sandboxed and bounded.** Generated code is audited before it is loaded and can reach nothing
  but the runtime object; every run has step, time and call-depth limits
  ([sandbox and limits](https://christophervr.github.io/vba-to-js/guide/sandbox)). Run documents you do not trust in a Worker.
- **Measured.** [Interpreter or compiler?](https://christophervr.github.io/vba-to-js/guide/choosing) has the benchmark figures; the
  [playground](https://christophervr.github.io/vba-to-js/playground) times both on your own code.

## Contributing

See [Contributing](https://christophervr.github.io/vba-to-js/contributing) and the [architecture notes](docs/architecture.md). The
conformance suite reads the corpus from a vba-interpreter checkout; `AGENTS.md` explains how to
link an unreleased interpreter.

## License

Apache-2.0. See [LICENSE](LICENSE).
