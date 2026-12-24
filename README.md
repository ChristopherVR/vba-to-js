# vba-to-js

[![npm](https://img.shields.io/npm/v/vba-to-js)](https://www.npmjs.com/package/vba-to-js)
[![CI](https://github.com/ChristopherVR/vba-to-js/actions/workflows/ci.yml/badge.svg)](https://github.com/ChristopherVR/vba-to-js/actions/workflows/ci.yml)
[![Docs](https://github.com/ChristopherVR/vba-to-js/actions/workflows/docs.yml/badge.svg)](https://christophervr.github.io/vba-to-js/)

[![Turn VBA into JavaScript](https://raw.githubusercontent.com/ChristopherVR/vba-to-js/main/.github/assets/home.png)](https://christophervr.github.io/vba-to-js/)

Compile VBA macros to standalone JavaScript, or translate them to readable TypeScript and back
to VBA. Compiled modules include the runtime. Translated projects include the helpers they use.

[Compare the outputs](https://christophervr.github.io/vba-to-js/) for a Fibonacci macro.
Switch between TypeScript and JavaScript, then choose **Compile and run** to see what
`Fib(20)` prints.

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
// Written next to the module, so it runs with nothing installed.
console.log(result.support.map((file) => file.fileName));
```

It prints the TypeScript, then the two support files to write next to it:

```ts
import {
	type Currency,
	type Double,
	asCurrency,
	asNumericVariant,
	Debug,
	doubleOperand,
	extendedDouble,
	finishDouble,
	Format,
	Round,
	variantCall,
	variantResult,
} from './vba-helpers.js';

// @vba Option Explicit

// The price after a discount, rounded to cents.
export function Discounted(price: Currency, pct: Double): Currency {
	return variantResult(asCurrency(Round(asNumericVariant(finishDouble(extendedDouble(doubleOperand(asNumericVariant(price, 'Currency')), '*', extendedDouble(1, '-', extendedDouble(pct, '/', 100)))), 'Double'), asNumericVariant(2, 'Integer'))));
}

export function Report() {
	let p: Currency = 0;
	p = variantCall(() => Discounted(80, 15));
	Debug.Print('Price: ', Format(p, '0.00'));
}
```

`vba-helpers.js` holds just the helpers the module uses (`Round`, `Format`, `Debug` here), so the
translated project runs in Node, Deno, Bun or a browser with nothing installed. With
`helpers: 'import'` the modules import `vba-to-js/helpers` instead.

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

`compileToModule` writes the same program as one ES module that imports nothing, and
`vba-to-js/host` has `hostClass` and the value functions for the objects a macro talks to
([running compiled programs](https://christophervr.github.io/vba-to-js/guide/running)).

A program reaches files, `Environ` and the clock only through the platform its session is given;
without one, file statements raise error 445. `nodePlatform` from `vba-to-js/node` gives it one
folder, read-only unless `write` is set, and `browserPlatform` with a `MemoryFileSystem` from
`vba-to-js/browser` gives it files in memory in any engine
([files and the platform](https://christophervr.github.io/vba-to-js/guide/files)).

## From the command line

```sh
npx vba-to-js translate macros/ --out ts/    # one .ts per module, plus vba-helpers.js
npx vba-to-js reverse ts/ --out vba/         # back to .bas and .cls
npx vba-to-js compile macros/ --out build/   # build/program.js, standalone
```

## What you get

| Job                        | API                                       | What it is for                                                                                                         |
| -------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Translate to TypeScript    | `translateModule` (`vba-to-js/translate`) | Readable TypeScript that keeps the VBA names, comments and types, with a `vba-helpers.js` of just the helpers it uses. |
| Compile and run            | `compileProgram` (`vba-to-js/compile`)    | Runs a macro at once, several times faster than interpreting it on loops and recursion.                                |
| Write a standalone program | `compileToModule`                         | One ES module that runs the macros anywhere, with the runtime inside.                                                  |
| Back to VBA                | `reverseModule` (`vba-to-js/reverse`)     | Translated or hand-written TypeScript back to `.bas` and `.cls` modules, and a `vba-to-js` command for folders.        |

- **VBA's rules, checked against Excel.** vba-to-js is built on the same parser and VBA rules as
  [vba-interpreter](https://github.com/ChristopherVR/vba-interpreter), so both behave alike, and
  the compiler passes a conformance corpus captured from real Excel
  ([what is supported](https://christophervr.github.io/vba-to-js/guide/compatibility)).
- **Checked and bounded.** Generated code is audited before it is loaded and can reach nothing
  but the runtime object it is given; every run has step, time and call-depth limits
  ([sandbox and limits](https://christophervr.github.io/vba-to-js/guide/sandbox)). See
  [Security](#security) for what that does not isolate.
- **Measured.** [Compiled or interpreted](https://christophervr.github.io/vba-to-js/guide/choosing) has benchmark figures, and the
  [playground](https://christophervr.github.io/vba-to-js/playground) compares both on your own code.
- **Back to VBA from any TypeScript.** What VBA has no form for is written as VBA that does the
  same job, with a `substitute` warning naming any difference: a closure becomes a class with an
  `Apply` method, `for ... in` a `For Each` over the keys, `xs.map(f)` a loop, `try`/`finally`
  `On Error GoTo` with labels. What has no meaningful VBA form (`eval` of text made at run time, some `Proxy` traps, decorators) is an
  error saying what to write instead
  ([back to VBA](https://christophervr.github.io/vba-to-js/guide/reverse)).

## Security

What the compiler checks, and what it does not: the generated JavaScript is parsed again (acorn)
and accepted only when every node, identifier and property is one the emitter writes; it is
evaluated in one place, with nothing but the runtime object in scope, and carries step, time and
call-depth checks. That makes a macro unable to name a global or reach `Function` through the
code it was compiled to. It is not an isolation boundary: the program runs in the host's realm,
reaches whatever host objects you pass, and a defect in the compiler or the check would run with
your page's or process's rights. A host that runs untrusted documents should run the program in a
Worker or a separate process with only the host objects it needs.

Translated code is ordinary JavaScript: it has no sandbox and no capability boundary, and runs
with the rights of whatever runs it. Translating a macro you do not trust and running the result
is running untrusted code; to run untrusted macros, use the compiler (`vba-to-js/compile`).

Two things are written verbatim, by design: `// @vba` pragma lines and the text of
`notTranslated(...)` calls are VBA the translator kept, and the reverse writes them back as they
are. Reverse only TypeScript you would trust as VBA.

## Contributing

See [Contributing](https://christophervr.github.io/vba-to-js/contributing) for the development setup, and the
[architecture notes](docs/architecture.md).

## License

Apache-2.0. See [LICENSE](LICENSE).

## Releases

A push to `main` queues an npm release only after the verification and documentation CI jobs pass.
The release workflow independently checks that exact push result, builds the tagged commit, and publishes with provenance. GitHub generates release notes and attaches the published npm archive.

Automatic versions follow the first-parent commit distance from `v0.1.0`. The source manifest stays unchanged on `main`; the release build stamps the package manifest from the tag before building. Versions can have gaps when a push contains several commits or fails CI. Rerun the same workflow to retry the same version, rather than making another tag. A release that finishes behind a newer version is published under the npm `backfill` tag without moving `latest` backward.
