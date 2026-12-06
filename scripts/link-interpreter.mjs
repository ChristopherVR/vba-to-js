// Development override: installs vba-interpreter from a local checkout instead of npm, to work
// against an unreleased interpreter change.
//
// package.json depends on the released range, which is what the published package carries. This
// script points the install at a checkout for one `bun install --no-save`, then restores
// package.json byte for byte, so nothing tracked changes and the lockfile is not rewritten.
// `bun install --force` goes back to the registry package.
//
// Usage: node scripts/link-interpreter.mjs [path-to-checkout] [--pull] [--build]
//   path   defaults to ../vba-to-js-deps/vba-interpreter (VBA_INTERPRETER_DIR overrides it)
//   --pull runs `git pull --ff-only` in the checkout first (committed code only)
//   --build installs and builds the checkout before linking (needed after a pull)
import { execFileSync } from 'node:child_process';
import { access, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const given = args.find((a) => !a.startsWith('--'));
const dep = resolve(
	root,
	given ?? process.env.VBA_INTERPRETER_DIR ?? '../vba-to-js-deps/vba-interpreter',
);
const shell = process.platform === 'win32';
const run = (cmd, argv, cwd, env = process.env) =>
	execFileSync(cmd, argv, { cwd, stdio: 'inherit', shell, env });

if (args.includes('--pull')) run('git', ['pull', '--ff-only'], dep);
if (args.includes('--build')) {
	run('bun', ['install', '--frozen-lockfile'], dep);
	run('node', ['scripts/clean.mjs'], dep);
	// The machine may set NODE_OPTIONS=--no-experimental-strip-types; tsdown loads a native config.
	run('bun', ['--bun', 'x', 'tsdown', '--config-loader', 'native'], dep, {
		...process.env,
		NODE_OPTIONS: '',
	});
}
await access(resolve(dep, 'dist')).catch(() => {
	throw new Error(`${dep} has no dist; run with --build first.`);
});

const manifest = resolve(root, 'package.json');
const original = await readFile(manifest, 'utf8');
const pkg = JSON.parse(original);
const rel = relative(root, dep).split('\\').join('/');
pkg.dependencies['vba-interpreter'] = `file:${isAbsolute(rel) ? dep : rel}`;
try {
	await writeFile(manifest, `${JSON.stringify(pkg, null, '\t')}\n`);
	run('bun', ['install', '--no-save', '--force'], root);
} finally {
	await writeFile(manifest, original);
}
console.log(`vba-interpreter linked from ${dep}`);
