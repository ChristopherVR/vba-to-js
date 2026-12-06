# vba-to-js

[![npm](https://img.shields.io/npm/v/vba-to-js)](https://www.npmjs.com/package/vba-to-js)
[![CI](https://github.com/ChristopherVR/vba-to-js/actions/workflows/ci.yml/badge.svg)](https://github.com/ChristopherVR/vba-to-js/actions/workflows/ci.yml)
[![Docs](https://github.com/ChristopherVR/vba-to-js/actions/workflows/docs.yml/badge.svg)](https://christophervr.github.io/vba-to-js/)

Turn VBA into JavaScript: translate macros to readable TypeScript you can keep, or compile them
and run them fast in a sandbox.

**[Documentation](https://christophervr.github.io/vba-to-js/)** | [Compile a macro](https://christophervr.github.io/vba-to-js/guide/getting-started) |
[Playground](https://christophervr.github.io/vba-to-js/playground) | [API reference](https://christophervr.github.io/vba-to-js/api/)

## Install

```sh
npm install vba-to-js
```

Node 22 or later, Bun and modern browsers. ESM, TypeScript types included.

## 30-second example

```ts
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
program.dispose();
```

It prints `completed ["Fib(25) = 75025 "]`.

## What you get

| Job                     | API                                          | What it is for                                                                                                        |
| ----------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Translate to TypeScript | `vba-to-js/helpers` (translator being built) | Readable TypeScript that keeps the VBA names and types; it can carry the helpers it uses, so it runs with no package. |
| Compile and run         | `compileProgram` (`vba-to-js/compile`)       | Runs a macro at once, several times faster than interpreting it on loops and recursion.                               |
| See the generated code  | `compileToSource`                            | The JavaScript, diagnostics and procedure list, without running anything.                                             |

- **VBA's rules, checked against Excel.** vba-to-js is built on the same parser and VBA rules as
  [vba-interpreter](https://github.com/ChristopherVR/vba-interpreter), so both behave alike, and
  the compiler passes a conformance corpus captured from real Excel
  ([what is supported](https://christophervr.github.io/vba-to-js/guide/compatibility)).
- **Sandboxed and bounded.** Generated code is audited before it is loaded and can reach nothing
  but the runtime object it is given; every run has step, time and call-depth limits
  ([sandbox and limits](https://christophervr.github.io/vba-to-js/guide/sandbox)).
- **Measured.** [Compiled or interpreted](https://christophervr.github.io/vba-to-js/guide/choosing) has benchmark figures, and the
  [playground](https://christophervr.github.io/vba-to-js/playground) compares both on your own code.

## Contributing

See [Contributing](https://christophervr.github.io/vba-to-js/contributing) for the development setup, and the
[architecture notes](docs/architecture.md).

## License

Apache-2.0. See [LICENSE](LICENSE).
