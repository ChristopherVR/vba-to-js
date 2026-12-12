// Packs the package, installs the tarball into a clean folder and imports every public subpath,
// then compiles and runs a small macro, runs a file macro over `vba-to-js/node`, translates the
// first to TypeScript and back, runs two standalone modules from a folder with nothing installed
// (one keeps a Scripting.Dictionary and writes files to the memory file system of the browser
// platform the module carries) and runs the command, so a missing file, a broken export map or a
// dependency the build forgot fails here instead of for a user.
//
// The smoke project installs vba-interpreter from npm, as a user would. To smoke-test against an
// unreleased interpreter, set VBA_INTERPRETER_DIR to a built checkout: its tarball is installed
// through an npm override instead.
import { execFileSync } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = new URL('../', import.meta.url);
const rootDir = fileURLToPath(root);
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (args, cwd) =>
	execFileSync(npm, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' });

// The pack below skips lifecycle scripts, so it ships whatever `bun run build` last wrote.
for (const [subpath, entry] of Object.entries(pkg.exports)) {
	if (typeof entry === 'string') continue;
	await access(new URL(entry.import, root)).catch(() => {
		throw new Error(`${subpath}: ${entry.import} is missing; run \`bun run build\` first.`);
	});
}
for (const spec of Object.values(pkg.dependencies ?? {})) {
	assert(!/^(?:file|link|workspace):/.test(spec), `Local dependency in package.json: ${spec}`);
}

const pack = (cwd, dest) =>
	JSON.parse(run(['pack', '--json', '--ignore-scripts', '--pack-destination', dest], cwd))[0];

const work = await mkdtemp(join(tmpdir(), 'vba-to-js-smoke-'));
try {
	const packed = pack(rootDir, work);
	for (const file of packed.files.map((f) => f.path)) {
		assert(
			!/\.test\.|__fixtures__|(^|\/)(src|scratch|bench|test-support)\//.test(file),
			`Tarball must not ship ${file}`,
		);
	}
	const smokePkg = { name: 'smoke', private: true, type: 'module' };
	if (process.env.VBA_INTERPRETER_DIR) {
		const dep = resolve(rootDir, process.env.VBA_INTERPRETER_DIR);
		await access(join(dep, 'dist')).catch(() => {
			throw new Error(`${dep} is not built; run \`node scripts/link-interpreter.mjs --build\`.`);
		});
		const interp = pack(dep, work);
		smokePkg.overrides = { 'vba-interpreter': `file:${join(work, interp.filename)}` };
	}
	await writeFile(join(work, 'package.json'), JSON.stringify(smokePkg));
	run(['install', '--no-audit', '--no-fund', join(work, packed.filename)], work);
	// Writes a Dictionary's entries to a file and reads them back; `Leave` ends with a file open,
	// which the run writes back.
	const fileMacro = [
		'Function Main() As String',
		'  Dim d As Object, k As Variant, s As String, line As String',
		'  Set d = CreateObject("Scripting.Dictionary")',
		'  d.Add "a", 1: d.Add "b", 2',
		'  Open "out.txt" For Output As #1',
		'  For Each k In d.Keys',
		'    Print #1, k; "="; d(k)',
		'  Next',
		'  Close #1',
		'  Open "out.txt" For Input As #1',
		'  Do Until EOF(1)',
		'    Line Input #1, line',
		'    s = s & line & ";"',
		'  Loop',
		'  Close #1',
		'  Main = s',
		'End Function',
		'Sub Leave()',
		'  Open "left.txt" For Output As #2',
		'  Print #2, "kept"',
		'End Sub',
		'',
	].join('\r\n');
	const checkRuntime = `
const dateBoundary = await p.run('DateBoundary');
if (dateBoundary.status !== 'completed' || dateBoundary.value?.v !== '0100-01-01 12:00:00|6')
  throw new Error('Date boundary: ' + JSON.stringify(dateBoundary));
const dateAddError = await p.run('DateAddError');
if (dateAddError.status !== 'runtime' || dateAddError.error?.number !== 13)
  throw new Error('DateAdd precedence: ' + JSON.stringify(dateAddError));
const weekNumber = await p.run('WeekNumber');
if (weekNumber.status !== 'completed' || weekNumber.value?.v !== '1|54|1')
  throw new Error('DatePart week rounding: ' + JSON.stringify(weekNumber));
const byteAssignment = await p.run('ByteAssignment');
if (byteAssignment.status !== 'completed' || byteAssignment.value?.v !== 'aXc')
  throw new Error('MidB byte assignment: ' + JSON.stringify(byteAssignment));
`;
	const subpaths = Object.keys(pkg.exports).filter((key) => !key.endsWith('.json'));
	const checks = subpaths.map((key) => `import('${pkg.name}${key.slice(1)}')`).join(', ');
	const macro = [
		'Function Main() As Long',
		'  Dim i As Long, t As Long',
		'  For i = 1 To 10',
		'    t = t + i',
		'  Next',
		'  Debug.Print "sum"; t',
		'  Main = t',
		'End Function',
		'Function DateBoundary() As String',
		'  Dim earliest As Date, earlier As Date, number As Long',
		'  earliest = CDate("1/1/100 12:00:00 PM")',
		'  On Error Resume Next',
		'  earlier = CDate(-657435#)',
		'  number = Err.Number',
		'  On Error GoTo 0',
		'  DateBoundary = Format(earliest, "yyyy-mm-dd hh:nn:ss") & "|" & CStr(number)',
		'End Function',
		'Function CDateErrors() As String',
		'  Dim typed As Double, boxed As Variant, value As Date, typedError As Long',
		'  typed = 3000000',
		'  boxed = typed',
		'  On Error Resume Next',
		'  value = CDate(typed)',
		'  typedError = Err.Number',
		'  Err.Clear',
		'  value = CDate(boxed)',
		'  CDateErrors = CStr(typedError) & "|" & CStr(Err.Number)',
		'End Function',
		'Private Function StoreStep(ByRef trace As String, ByVal label As String) As Long',
		'  trace = trace & label & ";"',
		'  StoreStep = 1',
		'End Function',
		'Function ArrayStoreOrder() As String',
		'  Dim trace As String, items(0 To 1) As Long',
		'  items(StoreStep(trace, "index")) = StoreStep(trace, "rhs")',
		'  ArrayStoreOrder = trace & CStr(items(1))',
		'End Function',
		'Function DateAddError() As Date',
		'  DateAddError = DateAdd(Null, "abc", #1/1/2024#)',
		'End Function',
		'Function WeekNumber() As String',
		'  Dim rollover As Date, week54 As Date, beforeEpoch As Date',
		'  rollover = CDate(CDbl(DateSerial(2023, 12, 31)) + 0.999999999)',
		'  week54 = CDate(CDbl(DateSerial(2024, 12, 30)) + 0.999999999)',
		'  beforeEpoch = CDate(CDbl(DateSerial(1898, 12, 31)) - 0.999999999)',
		'  WeekNumber = CStr(DatePart("ww", rollover)) & "|" & CStr(DatePart("ww", week54, 3, 1)) & "|" & CStr(DatePart("ww", beforeEpoch))',
		'End Function',
		'Function ByteAssignment() As String',
		'  Dim text As String',
		'  text = "abc"',
		'  MidB(text, 3, 2) = "X"',
		'  ByteAssignment = text',
		'End Function',
		'',
	].join('\r\n');
	await writeFile(
		join(work, 'smoke.mjs'),
		`const mods = await Promise.all([${checks}]);\n` +
			`for (const m of mods) if (Object.keys(m).length === 0) throw new Error('empty entry');\n` +
			`const { compileProgram, compileToSource } = await import('${pkg.name}');\n` +
			`const modules = [{ name: 'Module1', kind: 'standard', source: ${JSON.stringify(macro)} }];\n` +
			`if (!compileToSource({ modules }).source.includes('function')) throw new Error('no source');\n` +
			`const out = [];\n` +
			`const p = compileProgram({ modules, session: { debug: { print: (l) => out.push(l) } } });\n` +
			`const r = await p.run('Main');\n` +
			`if (r.status !== 'completed' || r.value?.v !== 55 || out[0] !== 'sum 55 ')\n` +
			`  throw new Error('run failed: ' + JSON.stringify({ r, out }));\n` +
			checkRuntime +
			`const { translateModule } = await import('${pkg.name}/translate');\n` +
			`const { reverseModule } = await import('${pkg.name}/reverse');\n` +
			`const ts = translateModule(modules[0]);\n` +
			`if (!ts.code.includes('export function Main(): Long')) throw new Error('translate: ' + ts.code);\n` +
			`const vba = reverseModule({ fileName: 'Module1.ts', source: ts.code });\n` +
			`if (!vba.code.includes('Public Function Main() As Long') || vba.diagnostics.length > 0)\n` +
			`  throw new Error('reverse: ' + vba.code + JSON.stringify(vba.diagnostics));\n` +
			`if (!ts.support.some((f) => f.fileName === 'vba-helpers.js' && !/^import /m.test(f.code)))\n` +
			`  throw new Error('no standalone helpers');\n` +
			`const { compileToModule } = await import('${pkg.name}/compile');\n` +
			`const { mkdtempSync, readFileSync, writeFileSync } = await import('node:fs');\n` +
			`const { dirname, join } = await import('node:path');\n` +
			`const bareDir = dirname(process.argv[2]);\n` +
			`writeFileSync(join(bareDir, ts.fileName), ts.code);\n` +
			`for (const file of ts.support) writeFileSync(join(bareDir, file.fileName), file.code);\n` +
			`writeFileSync(process.argv[2], (await compileToModule({ modules })).code);\n` +
			`const fileModules = [{ name: 'Module1', kind: 'standard', source: ${JSON.stringify(fileMacro)} }];\n` +
			`writeFileSync(process.argv[3], (await compileToModule({ modules: fileModules })).code);\n` +
			`const { nodePlatform } = await import('${pkg.name}/node');\n` +
			`const root = mkdtempSync(process.argv[4]);\n` +
			`const platform = nodePlatform({ root, write: true });\n` +
			`const np = compileProgram({ modules: fileModules, session: { platform } });\n` +
			`const nr = await np.run('Main');\n` +
			`const written = readFileSync(root + '/out.txt', 'latin1');\n` +
			`if (nr.status !== 'completed' || nr.value?.v !== 'a= 1 ;b= 2 ;' || written !== 'a= 1 \\r\\nb= 2 \\r\\n')\n` +
			`  throw new Error('node platform: ' + JSON.stringify({ nr, written }));\n` +
			`await np.run('Leave');\n` +
			`if (readFileSync(root + '/left.txt', 'latin1') !== 'kept\\r\\n')\n` +
			`  throw new Error('node platform: an open file was not written back');\n` +
			`console.log('ok', ${JSON.stringify(subpaths)}.join(' '), out[0].trim());\n`,
	);
	// A standalone module runs from a folder with no node_modules anywhere above it.
	const bare = await mkdtemp(join(tmpdir(), 'vba-to-js-bare-'));
	try {
		const program = join(bare, 'program.mjs');
		const files = join(bare, 'files.mjs');
		console.log(
			execFileSync(process.execPath, ['smoke.mjs', program, files, join(work, 'data-')], {
				cwd: work,
				encoding: 'utf8',
			}).trim(),
		);
		await writeFile(
			join(bare, 'run.mjs'),
			`import { createProgram } from './program.mjs';\n` +
				`const out = [];\n` +
				`const p = createProgram({ session: { debug: { print: (l) => out.push(l) } } });\n` +
				`const r = await p.run('Main');\n` +
				`if (r.status !== 'completed' || out[0] !== 'sum 55 ') throw new Error(JSON.stringify(r));\n` +
				checkRuntime +
				`console.log('ok standalone module');\n`,
		);
		console.log(
			execFileSync(process.execPath, ['run.mjs'], { cwd: bare, encoding: 'utf8' }).trim(),
		);
		// Readable TypeScript and its companion helpers also need no installed dependencies.
		await writeFile(
			join(bare, 'translated-run.mjs'),
			`import { ArrayStoreOrder, CDateErrors, WeekNumber } from './Module1.ts';\n` +
				`const errors = CDateErrors();\n` +
				`if (errors !== '6|13') throw new Error('Translated CDate: ' + errors);\n` +
				`if (ArrayStoreOrder() !== 'rhs;index;1') throw new Error('Translated typed array assignment');\n` +
				`if (WeekNumber() !== '1|54|1') throw new Error('Translated DatePart week rounding');\n` +
				`console.log('ok standalone translated dates and typed array assignment');\n`,
		);
		console.log(
			execFileSync(process.execPath, ['translated-run.mjs'], {
				cwd: bare,
				encoding: 'utf8',
			}).trim(),
		);
		// The browser platform comes from the module itself: the page needs nothing installed.
		await writeFile(
			join(bare, 'files-run.mjs'),
			`import { MemoryFileSystem, browserPlatform, createProgram } from './files.mjs';\n` +
				`const fs = new MemoryFileSystem();\n` +
				`const p = createProgram({ session: { platform: browserPlatform({ files: fs }) } });\n` +
				`const r = await p.run('Main');\n` +
				`if (r.status !== 'completed' || r.value?.v !== 'a= 1 ;b= 2 ;') throw new Error(JSON.stringify(r));\n` +
				`await p.run('Leave');\n` +
				`const text = new TextDecoder().decode(fs.read(fs.parse('left.txt')));\n` +
				`if (text !== 'kept\\r\\n') throw new Error('not written back: ' + JSON.stringify(text));\n` +
				`console.log('ok standalone module with a Dictionary and a memory file system');\n`,
		);
		console.log(
			execFileSync(process.execPath, ['files-run.mjs'], { cwd: bare, encoding: 'utf8' }).trim(),
		);
	} finally {
		await rm(bare, { recursive: true, force: true });
	}
	// The `vba-to-js` command the package's `bin` installs.
	const bin = join(work, 'node_modules', pkg.name, pkg.bin['vba-to-js']);
	const usage = execFileSync(process.execPath, [bin, 'help'], { encoding: 'utf8' });
	assert(usage.includes('vba-to-js translate'), `bin: ${usage}`);
	console.log('ok bin');
} finally {
	await rm(work, { recursive: true, force: true });
}
