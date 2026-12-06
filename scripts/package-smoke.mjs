// Packs the package, installs the tarball into a clean folder and imports every public subpath,
// then compiles and runs a small macro, so a missing file, a broken export map or a dependency the
// build forgot fails here instead of for a user.
//
// Until vba-interpreter is on npm, the smoke project installs it from a local checkout's tarball
// (VBA_INTERPRETER_DIR, default ../vba-to-js-deps/vba-interpreter, built) through an npm
// override. Set VBA_INTERPRETER_FROM_REGISTRY=1 to install it from npm instead.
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
	if (!process.env.VBA_INTERPRETER_FROM_REGISTRY) {
		const dep = resolve(
			rootDir,
			process.env.VBA_INTERPRETER_DIR ?? '../vba-to-js-deps/vba-interpreter',
		);
		await access(join(dep, 'dist')).catch(() => {
			throw new Error(`${dep} is not built; run \`node scripts/link-interpreter.mjs --build\`.`);
		});
		const interp = pack(dep, work);
		smokePkg.overrides = { 'vba-interpreter': `file:${join(work, interp.filename)}` };
	}
	await writeFile(join(work, 'package.json'), JSON.stringify(smokePkg));
	run(['install', '--no-audit', '--no-fund', join(work, packed.filename)], work);
	const subpaths = Object.keys(pkg.exports).filter((key) => !key.endsWith('.json'));
	const checks = subpaths.map((key) => `import('${pkg.name}${key.slice(1)}')`).join(', ');
	const macro =
		'Function Main() As Long\r\n  Dim i As Long, t As Long\r\n  For i = 1 To 10\r\n    t = t + i\r\n  Next\r\n  Debug.Print "sum"; t\r\n  Main = t\r\nEnd Function\r\n';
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
			`console.log('ok', ${JSON.stringify(subpaths)}.join(' '), out[0].trim());\n`,
	);
	console.log(
		execFileSync(process.execPath, ['smoke.mjs'], { cwd: work, encoding: 'utf8' }).trim(),
	);
} finally {
	await rm(work, { recursive: true, force: true });
}
