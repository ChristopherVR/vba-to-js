// Refreshes the local vba-interpreter checkout this package depends on (`file:` dependency) to the
// latest commit of its branch, rebuilds it, and reinstalls it here. Only committed code is used.
// Usage: node scripts/refresh-interpreter.mjs [path-to-checkout]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dep =
	process.argv[2] ??
	fileURLToPath(new URL('../../vba-to-js-deps/vba-interpreter', import.meta.url));
const shell = process.platform === 'win32';
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell });

run('git', ['pull', '--ff-only'], dep);
run('bun', ['install'], dep);
run('node', ['scripts/clean.mjs'], dep);
run('bun', ['--bun', 'x', 'tsdown'], dep);
run('bun', ['install', '--force'], root);
