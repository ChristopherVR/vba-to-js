# vba-to-js

[![npm](https://img.shields.io/npm/v/vba-to-js)](https://www.npmjs.com/package/vba-to-js)
[![CI](https://github.com/ChristopherVR/vba-to-js/actions/workflows/ci.yml/badge.svg)](https://github.com/ChristopherVR/vba-to-js/actions/workflows/ci.yml)
[![Docs](https://github.com/ChristopherVR/vba-to-js/actions/workflows/docs.yml/badge.svg)](https://christophervr.github.io/vba-to-js/)

Turn VBA into JavaScript: translate macros to readable TypeScript you can keep, or compile them
and run them fast in a sandbox.

**[Documentation](https://christophervr.github.io/vba-to-js/)** | [Translate a module](https://christophervr.github.io/vba-to-js/guide/translate) | [Compile a macro](https://christophervr.github.io/vba-to-js/guide/getting-started) |
[Playground](https://christophervr.github.io/vba-to-js/playground) | [API reference](https://christophervr.github.io/vba-to-js/api/)

## Install

```sh
npm install vba-to-js
```

Node 22 or later, Bun and modern browsers. ESM, TypeScript types included.

## Translate a module

```ts
import { translateModule } from 'vba-to-js/translate';

const result = translateModule({
	name: 'Pricing',
	kind: 'standard',
	source: [
		'Option Explicit',
		'',
		"' The price after a discount, rounded to cents.",
		'Public Function Discounted(ByVal price As Currency, ByVal pct As Double) As Currency',
		'    Discounted = Round(price * (1 - pct / 100), 2)',
		'End Function',
		'',
		'Public Sub Report()',
		'    Dim p As Currency',
		'    p = Discounted(80, 15)',
		'    Debug.Print "Price: "; Format(p, "0.00")',
		'End Sub',
	].join('\r\n'),
});

console.log(result.fileName);
console.log(result.code);
console.log(`${result.diagnostics.length} diagnostics`);
```

It prints the TypeScript:

```ts
import { type Currency, type Double, asCurrency, Debug, Format, Round } from 'vba-to-js/helpers';

// @vba Option Explicit

// The price after a discount, rounded to cents.
export function Discounted(price: Currency, pct: Double): Currency {
	return asCurrency(Round(price * (1 - pct / 100), 2));
}

export function Report() {
	let p: Currency = 0;
	p = Discounted(80, 15);
	Debug.Print('Price: ', Format(p, '0.00'));
}
```

## Compile and run a macro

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

| Job                     | API                                       | What it is for                                                                                                                  |
| ----------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Translate to TypeScript | `translateModule` (`vba-to-js/translate`) | Readable TypeScript that keeps the VBA names, comments and types; it can carry the helpers it uses, so it runs with no package. |
| Compile and run         | `compileProgram` (`vba-to-js/compile`)    | Runs a macro at once, several times faster than interpreting it on loops and recursion.                                         |
| See the generated code  | `compileToSource`                         | The JavaScript, diagnostics and procedure list, without running anything.                                                       |
| Back to VBA             | `reverseModule` (`vba-to-js/reverse`)     | Translated or hand-written TypeScript back to `.bas` and `.cls` modules, and a `vba-to-js` command for folders.                 |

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
