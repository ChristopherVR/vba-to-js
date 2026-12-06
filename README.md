# vba-to-js

Turns VBA into JavaScript, two ways:

- **Translate**: VBA modules to readable TypeScript, as if a person had written it (names,
  comments and structure kept, declared VBA types as TypeScript types), and that TypeScript back
  to VBA. Use it to move macros out of Office, to review them, or to edit them in TypeScript and
  take them back.
- **Compile**: VBA modules to fast JavaScript that runs them, in-process or as one module you
  write out and run anywhere. It is not meant to be read: it is the engine for running macros.

The output is plain JavaScript or TypeScript with no runtime dependency: a translated project
comes with `vba-helpers.js`, the few VBA semantics it uses that JavaScript lacks, and a compiled
module carries the runtime it needs. Either runs in any ES2022 engine (Node, Deno, Bun, a browser
or a Worker) with nothing installed.

```bash
npx vba-to-js translate macros/ --out ts/       # one .ts per module, plus vba-helpers.js
npx vba-to-js reverse ts/ --out vba/            # back to .bas and .cls
npx vba-to-js compile macros/ --out build/      # build/program.js, standalone
npx vba-to-js compile macros/ --out build/ --global Application --global Sheet1
                                                # host objects the program names
```

## Translate: VBA to TypeScript and back

<table>
<tr><th>VBA</th><th>TypeScript</th></tr>
<tr><td>

```vb
' ByRef parameters the procedure
' writes arrive as Ref<T>.
Public Sub Swap(a As Long, b As Long)
    Dim t As Long
    t = a
    a = b
    b = t
End Sub

Public Function Twice(n As Long) As Long
    Twice = n * 2
End Function
```

</td><td>

```ts
// ByRef parameters the procedure
// writes arrive as Ref<T>.
export function Swap(a: Ref<Long>, b: Ref<Long>) {
	let t: Long = 0;
	t = a.value;
	a.value = b.value;
	b.value = t;
}

export function Twice(n: Long): Long {
	return n * 2;
}
```

</td></tr>
<tr><td>

```vb
' Counter.cls
Private mCount As Long

Private Sub Class_Initialize()
    mCount = 1
End Sub

Public Property Get Count() As Long
    Count = mCount
End Property

Public Property Let Count(ByVal v As Long)
    mCount = v
End Property
```

</td><td>

```ts
export class Counter {
	private mCount: Long = 0;

	constructor() {
		this.mCount = 1;
	}

	get Count(): Long {
		return this.mCount;
	}

	set Count(v: Long) {
		this.mCount = v;
	}
}
```

</td></tr>
<tr><td>

```vb
Public Function SafeDivide(ByVal a As Double, _
        ByVal b As Double) As Double
    On Error GoTo Failed
    SafeDivide = a / b
    Exit Function
Failed:
    Debug.Print "error"; Err.Number
End Function
```

</td><td>

```ts
export function SafeDivide(a: Double, b: Double): Double {
	let result: Double = 0;
	// @vba On Error GoTo Failed
	try {
		result = vbDiv(a, b);
	} catch (e) {
		Err.capture(e);
		Debug.Print('error', Err.Number);
		Err.Clear();
	}
	return result;
}
```

</td></tr>
</table>

`Long`, `Double` and the other numeric types are aliases of `number`; `Ref<T>` is a cell for a
ByRef parameter the procedure writes; `vbDiv` is VBA's `/` (division by zero raises error 11);
`Err` and `Debug` behave as in VBA. Host objects (`Range`, `Worksheets`, `ActiveDocument`) are
reached through a `host` object you supply. Every construct either translates or is reported
with its VBA line and column; nothing is dropped silently. `// @vba` comments keep what
TypeScript has no place for (`Option Explicit`, labels), so the way back is faithful.

```ts
import { translateModules } from 'vba-to-js/translate';
import { reverseModules } from 'vba-to-js/reverse';

const { modules, support, diagnostics } = translateModules([
	{ name: 'Module1', kind: 'standard', source: vbaText },
]);
// modules: [{ fileName: 'Module1.ts', code, map, diagnostics }]
// support: vba-helpers.js and vba-helpers.d.ts, to write next to them

const back = reverseModules(modules.map((m) => ({ fileName: m.fileName, source: m.code })));
// back.modules: [{ fileName: 'Module1.bas', code, diagnostics }]
```

With `helpers: 'import'`, translated modules import `vba-to-js/helpers` instead of a
`vba-helpers.js` of their own, for projects that would rather share one copy.

`reverse` also reads hand-written TypeScript in a documented subset (functions, typed variables,
loops, `if` and `switch`, classes with accessors, `Ref<T>`, the helpers). See
[docs/translation.md](docs/translation.md) for the type mapping, the shapes control flow and
error handling take, what does not translate and why, and how close the round trip comes.

## Compile: run VBA

```ts
import { compileProgram } from 'vba-to-js/compile';

const program = compileProgram({
	modules: [
		{ name: 'Module1', kind: 'standard', source: 'Sub Hello()\n  Debug.Print "hi"\nEnd Sub' },
	],
	session: { debug: { print: (line) => console.log(line) } },
	limits: { maxMillis: 5_000 },
});
const result = await program.run('Hello'); // { status: 'completed', ok: true, ... }
```

`compileToModule(options)` writes the same program as one ES module that exports
`createProgram(options)` and imports nothing. Host objects are built with `hostClass` from
`vba-to-js/host` (or, for a written-out module, from the module itself, which exports the same
names):

```ts
import { hostClass, toStr, vStr } from 'vba-to-js/host';

const sheet = hostClass<Map<string, string>>({
	name: 'Worksheet',
	members: {
		Cell: {
			get: (cells, [a]) => vStr(cells.get(toStr(a)) ?? ''),
			let: (cells, [a], v) => void cells.set(toStr(a), toStr(v)),
		},
	},
});
compileProgram({ modules, globals: { Sheet1: sheet(new Map()) } });
```

A program reaches files, `Environ` and the clock only through the platform its session is
given; without one, file statements raise error 445. `vba-to-js/node` and `vba-to-js/browser`
build platforms that grant only what their options say:

```ts
import { nodePlatform } from 'vba-to-js/node';
import { browserPlatform, MemoryFileSystem } from 'vba-to-js/browser';

// Node: the program's files are one folder, read-only unless `write` is set.
compileProgram({ modules, session: { platform: nodePlatform({ root: './data', write: true }) } });

// Any engine: an in-memory file system the page can read back.
const files = new MemoryFileSystem({ files: { 'in.csv': 'a,1\r\n' } });
compileProgram({ modules, session: { platform: browserPlatform({ files }) } });
```

A written-out module exports `browserPlatform` and `MemoryFileSystem` too, so it runs files with
nothing installed. Translated code calls the file functions (`Dir`, `Kill`, `FileLen`, ...) over
the platform given to `configureHelpers`, which must answer synchronously (a `MemoryFileSystem`);
file statements (`Open`, `Print #`, ...) are not translated.

What the compiler checks, and what it does not: the generated JavaScript is parsed again (acorn)
and accepted only when every node, identifier and property is one the emitter writes; it is
evaluated in one place, with nothing but the runtime object in scope, and carries step, time and
call-depth checks. That makes a macro unable to name a global or reach `Function` through the
code it was compiled to. It is not an isolation boundary: the program runs in the host's realm,
reaches whatever host objects you pass, and a defect in the compiler or the check would run with
your page's or process's rights. A host that runs untrusted documents should run the program in a
Worker or a separate process with only the host objects it needs (see
[docs/architecture.md](docs/architecture.md)).

Translated TypeScript has no such check at all. It is ordinary JavaScript that runs with the
rights of whatever runs it: translating a macro you do not trust and running the result is
running untrusted code. The translator makes sure the VBA's text cannot turn into code by itself
(comments, names and strings only ever land as comments, escaped identifiers and quoted strings;
see [docs/translation.md](docs/translation.md#safety)), but the program it writes does what the
macro does. To run untrusted macros, compile them.

## Entry points

| Import                | For                                                                           |
| --------------------- | ----------------------------------------------------------------------------- |
| `vba-to-js/translate` | `translateModules`, `translateModule`: VBA to TypeScript                      |
| `vba-to-js/reverse`   | `reverseModules`, `reverseModule`: TypeScript to VBA                          |
| `vba-to-js/compile`   | `compileProgram`, `compileToModule`, `compileToSource`: run VBA               |
| `vba-to-js/host`      | `hostClass`, value functions and the program, result and platform types       |
| `vba-to-js/browser`   | `browserPlatform`, `MemoryFileSystem`, `OpfsFileSystem`: files in any engine  |
| `vba-to-js/node`      | `nodePlatform`, `NodeFileSystem`: a folder of the machine, under Node         |
| `vba-to-js/helpers`   | The helpers translated code imports, when translated with `helpers: 'import'` |
| `vba-to-js`           | Everything but the helpers and the platforms                                  |

The `vba-to-js` command (`translate`, `reverse`, `compile`; `vba-to-js help` for the options) is
installed with the package.

vba-to-js is built on the same parser and VBA rules as
[vba-interpreter](https://github.com/ChristopherVR/vba-interpreter), so both behave alike.
Working on this repository: see [AGENTS.md](AGENTS.md).

## License

Apache-2.0. See [LICENSE](LICENSE).
