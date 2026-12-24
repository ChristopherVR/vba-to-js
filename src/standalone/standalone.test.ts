// Standalone output runs with nothing installed. A sample of the vba-interpreter conformance
// corpus is translated (`translateModules`, standalone by default) and compiled
// (`compileToModule`), written to a temporary folder with no node_modules above it, and run in a
// Worker; the output must match what Excel gave. The translated TypeScript is turned into
// JavaScript file by file (types stripped, imports untouched), so the files that run are the
// files the translator wrote. Neither may import anything but each other.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { build } from 'tsdown';
import { afterAll, describe, expect, it } from 'vitest';
import { compileToModule } from '../compile/index';
import known from '../translate/semantic-known.json';
import {
	corpusAvailable,
	loadRunner,
	type CorpusCase,
	type CorpusExpected,
} from '../translate/test-support/corpus';
import { OFFICE_HOST_GLOBALS, translateModules } from '../translate/index';
import { standaloneHelpers } from './helpers';
import { shake } from './shake';
import { shakeDeclarations } from './shake-dts';

/** One case in this many of those the translator passes. */
const EVERY = 8;

const root = mkdtempSync(join(tmpdir(), 'vba-to-js-standalone-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A bare or absolute import specifier: something the folder does not hold. */
const FOREIGN_IMPORT =
	/(?:^|\n)\s*(?:import|export)[^'"]*from\s*['"](?!\.\/)[^'"]*['"]|\bimport\(\s*['"](?!\.\/)/;

/** Runs `script` (an ES module file) in a Worker and gives back what it posts. */
function inWorker(script: string, data: unknown): Promise<CorpusExpected> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(pathToFileURL(script), { workerData: data });
		worker.once('message', (m: CorpusExpected) => {
			void worker.terminate();
			resolve(m);
		});
		worker.once('error', reject);
	});
}

/** The worker that runs a translated case: the host object is set before the modules load. */
const TRANSLATED_WORKER = `import { parentPort, workerData } from 'node:worker_threads';
const output = [];
globalThis.__vbaToJsHost = { ConformanceOutput: { Add: (s) => void output.push(String(s)) } };
const helpers = await import('./vba-helpers.js');
const platform = workerData.files ? helpers.browserPlatform({ files: new helpers.MemoryFileSystem() }) : undefined;
helpers.configureHelpers({ locale: workerData.locale, platform });
let result = null, error = null, ended = false;
try {
	if (workerData.files) await (await import('./HarnessFiles.js')).Enter();
	const value = await (await import('./Conformance.js')).Main();
	if (workerData.isFunction) result = await (await import('./Harness.js')).Show(value);
} catch (e) {
	if (e && e.reason === 'end') ended = true;
	else if (e && typeof e.number === 'number') error = { number: e.number, description: e.description };
	else error = { number: -1, description: String(e) };
}
parentPort.postMessage({ output, result, error, ended });
`;

/** The worker that runs a compiled module, with a sink built from the module's own host API. */
const COMPILED_WORKER = `import { parentPort, workerData } from 'node:worker_threads';
import { createProgram, hostClass, toStr, EMPTY, browserPlatform, MemoryFileSystem } from './program.js';
const output = [];
const sink = hostClass({ name: 'ConformanceOutput', members: { Add: { call: (_, [s]) => (output.push(toStr(s)), EMPTY) } } });
const platform = workerData.files ? browserPlatform({ files: new MemoryFileSystem() }) : undefined;
const program = createProgram({ globals: { ConformanceOutput: sink(null) }, session: { locale: workerData.locale, platform } });
if (workerData.files && !(await program.run('HarnessFiles.Enter')).ok) throw new Error('Could not enter the file case directory');
const run = await program.run('Conformance.Main');
let result = null;
if (run.status === 'completed' && workerData.isFunction) {
	const shown = await program.run('Harness.Show', [run.value ?? EMPTY]);
	result = shown.ok && shown.value ? toStr(shown.value) : '<Show failed>';
}
const error = run.status === 'runtime' && run.error
	? { number: run.error.number, description: run.error.description }
	: !run.ok ? { number: -1, description: run.status + ': ' + (run.error?.description ?? run.message ?? '') } : null;
parentPort.postMessage({ output, result, error, ended: run.status === 'end' });
`;

const HOST_SOURCE = 'export const host: any = (globalThis as any).__vbaToJsHost;\n';

/** Writes a translated case and its JavaScript; returns the folder that runs. */
async function writeTranslated(c: CorpusCase, async = false): Promise<string> {
	const result = translateModules(c.modules, {
		async,
		hostGlobals: [...OFFICE_HOST_GLOBALS, 'ConformanceOutput', 'Service'],
		sourceMap: false,
	});
	const src = join(root, c.name, 'ts');
	const out = join(root, c.name, 'js');
	mkdirSync(src, { recursive: true });
	for (const f of [...result.modules, ...result.support])
		writeFileSync(join(src, f.fileName), f.code);
	writeFileSync(join(src, 'host.ts'), HOST_SOURCE);
	await build({
		config: false,
		logLevel: 'error',
		cwd: src,
		entry: readdirSync(src)
			.filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.d.ts'))
			.map((f) => join(src, f)),
		unbundle: true,
		outDir: out,
		format: ['esm'],
		platform: 'neutral',
		target: 'es2022',
		dts: false,
		sourcemap: false,
		treeshake: false,
		outExtensions: () => ({ js: '.js' }),
	});
	writeFileSync(join(out, 'run.mjs'), TRANSLATED_WORKER);
	return out;
}

describe('the tree-shakers', () => {
	it('tree-shakes to the names asked for and what they reach', () => {
		const source =
			'const TABLE = new Map();\nfunction add(k) { TABLE.set(k, k); }\nfor (const k of [1]) TABLE.set(k, 0);\n' +
			'function unused() { return 1; }\nfunction twice(x) { return add(x), x * 2; }\n' +
			'export { twice as double, unused };\n';
		const shaken = shake(source, ['double']);
		expect(shaken).toContain('TABLE.set(k, 0)');
		expect(shaken).not.toContain('unused');
		expect(shaken).toContain('export { twice as double };');
		expect(() => shake(source, ['missing'])).toThrow(/does not export missing/);
	});

	it('gives a project that uses files the browser platform to run them over', () => {
		const exported = (names: string[]) => {
			const js = standaloneHelpers(names).find((f) => f.fileName.endsWith('.js'))?.code ?? '';
			return /^export \{([^}]*)\}/m.exec(js)?.[1] ?? '';
		};
		expect(exported(['Len'])).not.toContain('browserPlatform');
		expect(exported(['Len', 'FileLen'])).toMatch(/browserPlatform/);
		expect(exported(['Len', 'FileLen'])).toMatch(/MemoryFileSystem/);
		expect(exported(['VbaFiles'])).toMatch(/MemoryFileSystem/);
		for (const fn of ['Input$', 'InputB', 'InputB$'])
			expect(exported([fn])).toContain('MemoryFileSystem');
		expect(exported(['VbaFilesAsync'])).toMatch(/MemoryFileSystem/);
	});

	it('shakes declarations to the same export list', () => {
		const source =
			'/** A. */\ntype A = number;\ninterface B { a: A }\ntype C = string;\n' +
			'export declare function f(b: B): A;\nexport declare function g(): C;\nexport type { A, C };\n';
		const shaken = shakeDeclarations(source, ['f', 'A', 'missing']);
		expect(shaken).toContain('/** A. */\ntype A = number;');
		expect(shaken).toContain('interface B');
		expect(shaken).toContain('declare function f(b: B): A;');
		expect(shaken).not.toContain('function g');
		expect(shaken).not.toContain('type C');
		expect(shaken).toContain('export { A, f };');
	});
});

async function expectStandaloneOutput(
	name: string,
	source: string,
	output: string[],
	basic = false,
) {
	const c: CorpusCase = {
		name,
		modules: [{ kind: 'standard', name: 'Conformance', source, ...(basic && { basic }) }],
		isFunction: false,
		expected: undefined,
	};
	const expected: CorpusExpected = { output, result: null, error: null, ended: false };
	const data = { isFunction: false };
	const translated = await writeTranslated(c);
	for (const file of readdirSync(translated))
		if (file !== 'run.mjs')
			expect(readFileSync(join(translated, file), 'utf8')).not.toMatch(FOREIGN_IMPORT);

	const compiled = await compileToModule({ modules: c.modules, globals: ['ConformanceOutput'] });
	expect(compiled.code).not.toMatch(FOREIGN_IMPORT);
	const dir = join(root, c.name, 'compiled');
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, 'program.js'), compiled.code);
	writeFileSync(join(dir, 'run.mjs'), COMPILED_WORKER);
	expect(await inWorker(join(dir, 'run.mjs'), data)).toEqual(expected);
	expect(await inWorker(join(translated, 'run.mjs'), data)).toEqual(expected);
}

it('lets native callers request exact LongLong results from standalone output', async () => {
	const out = await writeTranslated({
		name: 'exact-longlong',
		modules: [
			{
				kind: 'standard',
				name: 'Conformance',
				source: `Public Function Total() As LongLong
    Total = 9223372036854775807^
End Function

Public Function NegativeTotal() As LongLong
    NegativeTotal = CLngLng("-9223372036854775808")
End Function

Public Function DefaultTotal() As LongLong
End Function

Public Function IncrementedTotal() As String
    IncrementedTotal = CStr(NegativeTotal() + 1^)
End Function`,
			},
		],
		isFunction: false,
		expected: undefined,
	});
	const script = join(out, 'longlong.mjs');
	writeFileSync(
		script,
		`import assert from 'node:assert/strict';
import { configureHelpers, exactLongLongResult } from './vba-helpers.js';
import { Total, NegativeTotal, DefaultTotal, IncrementedTotal } from './Conformance.js';
assert.throws(() => Total(), { number: 6 });
assert.equal(exactLongLongResult(Total), '9223372036854775807');
assert.equal(exactLongLongResult(NegativeTotal), '-9223372036854775808');
assert.equal(exactLongLongResult(DefaultTotal), '0');
assert.equal(IncrementedTotal(), '-9223372036854775807');
assert.throws(() => exactLongLongResult(() => 9007199254740992), TypeError);
assert.equal(DefaultTotal(), 0);
configureHelpers({ roundNumbers: true });
assert.equal(Total(), Number('9223372036854775807'));
`,
	);
	execFileSync(process.execPath, [script]);
});

it('runs an asynchronous translation with nothing installed', async () => {
	const out = await writeTranslated(
		{
			name: 'async-project',
			modules: [
				{
					kind: 'standard',
					name: 'Conformance',
					source: `Public Function Total() As LongLong
    Total = Service.Count() + 9223372036854775806^
End Function
Public Function Twice(ByVal n As Long) As Long
    Twice = n * 2
End Function
Public Sub Main()
    Dim s As String, part
    Open "a.txt" For Output As #1
    Print #1, Service.Name
    Close #1
    Open "a.txt" For Input As #1
    Line Input #1, s
    Close #1
    Service.Say s & Twice(Service.Count())
    For Each part In Service.Parts()
        Service.Say part
    Next
    On Error Resume Next
    Service.Fail
    Service.Say Err.Number & " " & CreateObject("Scripting.FileSystemObject").FileExists("a.txt")
End Sub`,
				},
			],
			isFunction: false,
			expected: undefined,
		},
		true,
	);
	for (const file of readdirSync(out).filter((f) => f !== 'run.mjs'))
		expect(readFileSync(join(out, file), 'utf8')).not.toMatch(FOREIGN_IMPORT);
	const script = join(out, 'service.mjs');
	writeFileSync(
		script,
		`import assert from 'node:assert/strict';
const later = (v) => new Promise((done) => setTimeout(() => done(v), 1));
const said = [];
globalThis.__vbaToJsHost = { Service: {
	Name: later('svc'),
	Count: () => later(1),
	Say: (s) => later(null).then(() => said.push(s)),
	Fail: () => later(null).then(() => { throw new Error('gone'); }),
	Parts: () => (async function* () { yield await later('a'); yield await later('b'); })(),
} };
const helpers = await import('./vba-helpers.js');
const files = new helpers.MemoryFileSystem();
const slow = new Proxy(files, { get: (target, key) => typeof target[key] === 'function'
	? (...args) => later(null).then(() => target[key](...args)) : target[key] });
helpers.configureHelpers({ platform: helpers.browserPlatform({ files: slow }) });
const { Main, Total, Twice } = await import('./Conformance.js');
assert.equal(Twice(4), 8);
await Main();
assert.deepEqual(said, ['svc2', 'a', 'b', '51 True']);
assert.equal(await helpers.exactLongLongResultAsync(Total), '9223372036854775807');
`,
	);
	execFileSync(process.execPath, [script]);
}, 30_000);

it('keeps plain Basic references through both dependency-free back ends', async () => {
	const source = `Option VBASupport 0
Sub Main()
    Dim sink As Object, slots As Variant
    sink = ConformanceOutput
    slots = Array(0)
    slots(0) = sink
    tmp = slots(0)
    tmp.Add "stored"
End Sub`;
	await expectStandaloneOutput('plain-basic-local', source, ['stored'], true);
});

it('keeps Basic and VBA color channels distinct without runtime imports', async () => {
	const source = `Option VBASupport 0
Sub Main()
    Dim packed As Long
    packed = RGB(1, 2, 3)
    ConformanceOutput.Add CStr(packed)
    ConformanceOutput.Add CStr(VBA.RGB(1, 2, 3))
    ConformanceOutput.Add Red(packed) & ":" & Green(packed) & ":" & Blue(packed)
End Sub`;
	await expectStandaloneOutput('plain-basic-colors', source, ['66051', '197121', '1:2:3'], true);
});

it('keeps wide values through typed arrays and arithmetic without runtime imports', async () => {
	const source = `Option Explicit
Sub Main()
    Dim price As Currency, totals(1 To 2) As LongLong, i As LongLong, count As Integer
    price = CCur("900000000000000.0001")
    totals(1) = 9007199254740993^
    ConformanceOutput.Add CStr(price + 0.0001@)
    ConformanceOutput.Add CStr(totals(1))
    For i = 9007199254740992^ To totals(1)
        count = count + 1
        If count > 3 Then Exit For
    Next
    ConformanceOutput.Add CStr(count)
End Sub`;
	await expectStandaloneOutput('exact-storage-local', source, [
		'900000000000000.0002',
		'9007199254740993',
		'2',
	]);
});

it('keeps Double intermediates and rounded library calls in dependency-free output', async () => {
	const source = `Option Explicit
Public Sub Main()
    Dim a As Double, b As Double
    a = 9007199254740992#
    b = 1#
    ConformanceOutput.Add CStr(a + b - a)
    ConformanceOutput.Add CStr(-(-a - b) - a)
    ConformanceOutput.Add CStr(Abs(-a - b) - a)
    ConformanceOutput.Add CStr(VBA.Math.Abs(a + b) - a)
    a = 1#
    ConformanceOutput.Add CStr(Int(a - 1E-18))
    ConformanceOutput.Add CStr(VBA.Int(a - 1E-18))
End Sub`;
	await expectStandaloneOutput('double-expression-local', source, ['1', '1', '1', '0', '0', '1']);
});

it('returns Null for a missing Like operand in dependency-free output', async () => {
	const source = `Option Explicit
Option Compare Text
Public Sub Main()
    Dim missing As Variant
    missing = Null
    ConformanceOutput.Add TypeName(missing Like "*")
    ConformanceOutput.Add TypeName("abc" Like missing)
    If missing Like "*" Then
        ConformanceOutput.Add "True branch"
    Else
        ConformanceOutput.Add "False branch"
    End If
    ConformanceOutput.Add CStr("abc" Like "A*")
    ConformanceOutput.Add CStr("abc" Like "Z*")
End Sub`;
	await expectStandaloneOutput('like-null-local', source, [
		'Null',
		'Null',
		'False branch',
		'True',
		'False',
	]);
});

it('reproduces the captured VBA byte conversion and Err values without runtime imports', async () => {
	const source = `Option Explicit
Public Sub Main()
    ConformanceOutput.Add "first byte " & CStr(AscB(ChrB(0))) & " " & CStr(AscB(ChrB$(255)))
    ConformanceOutput.Add "rounded in range " & CStr(AscB(ChrB(-0.5))) & " " & CStr(AscB(ChrB$(254.5)))

    On Error Resume Next
    Dim result As Variant
    result = ChrB(-1)
    ConformanceOutput.Add "negative byte " & CStr(Err.Number)
    Err.Clear
    result = ChrB$(256)
    ConformanceOutput.Add "byte overflow " & CStr(Err.Number)
    Err.Clear
    result = ChrB(255.5)
    ConformanceOutput.Add "rounds out of range " & CStr(Err.Number)
    Err.Clear
    result = ChrB(Null)
    ConformanceOutput.Add "null " & CStr(Err.Number)
    Err.Clear
    result = ChrB("not a number")
    ConformanceOutput.Add "type mismatch " & CStr(Err.Number)
End Sub`;
	// Same Err values and successful bytes as the captured strings_chrb_coercion VBA fixture.
	await expectStandaloneOutput('chr-b-coercion-local', source, [
		'first byte 0 255',
		'rounded in range 0 254',
		'negative byte 6',
		'byte overflow 6',
		'rounds out of range 6',
		'null 94',
		'type mismatch 13',
	]);
});

describe.skipIf(!corpusAvailable)('standalone output', () => {
	it(
		'translated and compiled programs run in a Worker with nothing installed',
		{ timeout: 600_000 },
		async () => {
			const runner = await loadRunner();
			const cases = runner
				.loadConformanceCases()
				.filter((c) => c.expected && !(c.name in known))
				.filter(
					(c, i) =>
						[
							'args_optional_byref',
							'args_optional_defaults',
							'args_paramarray',
							'op_is_nothing',
							'op_null_propagation',
							'op_typeof',
							'file_write',
							'file_fso_text',
						].includes(c.name) || i % EVERY === 0,
				);
			const failures: string[] = [];
			for (const c of cases) {
				const data = {
					locale: runner.CAPTURE_LOCALE,
					isFunction: c.isFunction,
					files: c.modules.some((m) => m.name === 'HarnessFiles'),
				};
				const expected = c.expected as CorpusExpected;

				const translated = await writeTranslated(c);
				for (const f of readdirSync(translated)) {
					const text = readFileSync(join(translated, f), 'utf8');
					if (f !== 'run.mjs' && FOREIGN_IMPORT.test(text))
						failures.push(`${c.name}: ${f} imports a package`);
				}
				if (!runner.sameOutcome(expected, await inWorker(join(translated, 'run.mjs'), data)))
					failures.push(`${c.name}: translated output differs`);

				const compiled = await compileToModule({
					modules: c.modules,
					globals: ['ConformanceOutput'],
				});
				const dir = join(root, c.name, 'compiled');
				mkdirSync(dir, { recursive: true });
				writeFileSync(join(dir, 'program.js'), compiled.code);
				writeFileSync(join(dir, 'run.mjs'), COMPILED_WORKER);
				if (FOREIGN_IMPORT.test(compiled.code))
					failures.push(`${c.name}: program.js imports a package`);
				if (!runner.sameOutcome(expected, await inWorker(join(dir, 'run.mjs'), data)))
					failures.push(`${c.name}: compiled output differs`);
			}
			console.log(
				`standalone: ${cases.length} corpus cases run translated and compiled in a Worker`,
			);
			expect(cases.length).toBeGreaterThan(10);
			expect(failures).toEqual([]);
		},
	);
});

it('matches Excel TypeOf Object outcomes in standalone translated output', async () => {
	const source = `Option Explicit
Private Type Sample
    Count As Long
End Type
Public Sub Main()
    Dim live As Collection, absent As Object, value As Variant
    Dim result As Boolean, sampleValue As Sample
    Set live = New Collection
    Set value = live
    ConformanceOutput.Add CStr(TypeOf live Is Object)
    ConformanceOutput.Add CStr(TypeOf value Is oBjEcT)
    ConformanceOutput.Add CStr(TypeName(live) = "Object")
    ConformanceOutput.Add CStr(TypeOf sampleValue Is Object)
    On Error Resume Next
    result = TypeOf absent Is Object
    ConformanceOutput.Add CStr(Err.Number)
    Err.Clear
    value = 42
    ConformanceOutput.Add CStr(TypeOf value Is Object)
    value = Empty
    ConformanceOutput.Add CStr(TypeOf value Is Object)
    value = Null
    ConformanceOutput.Add CStr(TypeOf value Is Object)
    value = VBA.Array(1)
    ConformanceOutput.Add CStr(TypeOf value Is Object)
    ConformanceOutput.Add CStr(Err.Number)
End Sub`;
	const c: CorpusCase = {
		name: 'type-of-object-local',
		modules: [{ kind: 'standard', name: 'Conformance', source }],
		isFunction: false,
		expected: undefined,
	};
	const translated = await writeTranslated(c);
	for (const file of readdirSync(translated))
		if (file !== 'run.mjs')
			expect(readFileSync(join(translated, file), 'utf8')).not.toMatch(FOREIGN_IMPORT);
	expect(await inWorker(join(translated, 'run.mjs'), { isFunction: false })).toEqual({
		output: ['True', 'True', 'False', 'False', '91', 'False', 'False', 'False', 'False', '0'],
		result: null,
		error: null,
		ended: false,
	});
});

it('runs Optional Variant defaults and ParamArray holes without installed packages', async () => {
	const source = `Option Explicit
Private Function WithDefault(Optional ByVal v As Variant = 7) As String
    WithDefault = CStr(IsMissing(v)) & "|" & CStr(IsEmpty(v)) & "|" & CStr(v)
End Function
Private Function Presence(ParamArray v() As Variant) As String
    Presence = CStr(IsMissing(v(0))) & "|" & CStr(IsEmpty(v(1))) & "|" & CStr(IsMissing(v(1)))
End Function
Public Sub Main()
    Dim v As Variant
    ConformanceOutput.Add WithDefault()
    ConformanceOutput.Add WithDefault(v)
    ConformanceOutput.Add WithDefault(Empty)
    ConformanceOutput.Add Presence(, Empty)
End Sub`;
	const c: CorpusCase = {
		name: 'optional-variant-local',
		modules: [{ kind: 'standard', name: 'Conformance', source }],
		isFunction: false,
		expected: undefined,
	};
	const expected: CorpusExpected = {
		output: ['False|False|7', 'False|True|', 'False|True|', 'True|True|False'],
		result: null,
		error: null,
		ended: false,
	};
	const data = { isFunction: false };
	const translated = await writeTranslated(c);
	for (const file of readdirSync(translated))
		if (file !== 'run.mjs')
			expect(readFileSync(join(translated, file), 'utf8')).not.toMatch(FOREIGN_IMPORT);

	const compiled = await compileToModule({ modules: c.modules, globals: ['ConformanceOutput'] });
	expect(compiled.code).not.toMatch(FOREIGN_IMPORT);
	const dir = join(root, c.name, 'compiled');
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, 'program.js'), compiled.code);
	writeFileSync(join(dir, 'run.mjs'), COMPILED_WORKER);
	expect(await inWorker(join(dir, 'run.mjs'), data)).toEqual(expected);
	expect(await inWorker(join(translated, 'run.mjs'), data)).toEqual(expected);
});

it('keeps named TypeOf distinct from TypeName in dependency-free output', async () => {
	const source = `Option Explicit
Option Compare Binary
Public Sub Main()
    Dim value As Collection, missing As Object
    Set value = New Collection
    ConformanceOutput.Add CStr(TypeName(value) = "COLLECTION")
    ConformanceOutput.Add CStr(TypeOf value Is cOlLeCtIoN)
    ConformanceOutput.Add CStr(TypeName(missing) = "Collection")
    On Error Resume Next
    ConformanceOutput.Add CStr(TypeOf missing Is Collection)
    ConformanceOutput.Add CStr(Err.Number)
End Sub`;
	await expectStandaloneOutput('translated_typeof_named', source, ['False', 'True', 'False', '91']);
});

it('preserves declared Len and LenB widths in dependency-free output', async () => {
	const source = `Option Explicit
Private Function Width(ByRef value As Long) As String
    Width = CStr(Len(value)) & ":" & CStr(LenB(value))
End Function
Public Sub Main()
    Dim small As Integer, whole As Long, real As Double, flag As Boolean, octet As Byte
    Dim boxed As Variant, text As String, absent As Variant
    small = 7: whole = 40000: real = 1.25: flag = True: octet = 9
    boxed = whole
    text = "ab"
    absent = Null
    ConformanceOutput.Add CStr(Len(small)) & ":" & CStr(VBA.LenB(small)) & ":" & Width(whole)
    ConformanceOutput.Add CStr(Len(real)) & ":" & CStr(Len(flag)) & ":" & CStr(LenB(octet))
    ConformanceOutput.Add CStr(Len(boxed)) & ":" & CStr(Len(CStr(40000)))
    ConformanceOutput.Add CStr(Len(text)) & ":" & CStr(LenB(text)) & ":" & CStr(IsNull(Len(absent)))
End Sub`;
	await expectStandaloneOutput('translated_declared_len', source, [
		'2:2:4:4',
		'8:2:1',
		'5:5',
		'2:4:True',
	]);
});
