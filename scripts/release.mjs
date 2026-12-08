import { appendFile, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { channelFor } from './release-plan.mjs';
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const tag = process.env.RELEASE_TAG;
assert(
	tag === `v${pkg.version}`,
	`RELEASE_TAG must exactly match v${pkg.version}; got ${tag || '(missing)'}`,
);
assert(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version), 'Invalid package version');
assert.equal(pkg.name, 'vba-to-js');
assert(!pkg.private, 'Package must be public');
for (const spec of Object.values(pkg.dependencies || {}))
	assert(!/^(?:file|link|workspace):/.test(spec), 'Local dependency leaked into release');
const result = spawnSync('git', ['rev-parse', `${tag}^{commit}`], { encoding: 'utf8' });
assert.equal(result.status, 0, 'Release tag must exist');
const head = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
assert.equal(result.stdout.trim(), head.stdout.trim(), 'Checkout must match the release tag');
if (process.argv.includes('--check')) {
	console.log(`Validated ${pkg.name}@${pkg.version} from ${tag}`);
	process.exit(0);
}

const registry = `https://registry.npmjs.org/${encodeURIComponent(pkg.name)}`;
const [response, latest] = await Promise.all([
	fetch(`${registry}/${pkg.version}`, { cache: 'no-store' }),
	fetch(`${registry}/latest`, { cache: 'no-store' }),
]);
assert(
	latest.ok || latest.status === 404,
	`Latest lookup failed (${latest.status}); refusing to publish`,
);
const latestVersion = latest.ok ? (await latest.json()).version : undefined;
const channel = channelFor(pkg.version, latestVersion);
if (process.env.GITHUB_OUTPUT) {
	await appendFile(process.env.GITHUB_OUTPUT, `latest=${channel === 'latest'}\n`);
}
if (response.ok) {
	const published = await response.json();
	if (process.env.AUTOMATIC_RELEASE === 'true') {
		assert.equal(
			published.gitHead,
			head.stdout.trim(),
			'Published version belongs to a different commit',
		);
	}
	console.log(`${pkg.name}@${pkg.version} is already published; nothing to do.`);
	process.exit(0);
}
assert.equal(
	response.status,
	404,
	`Registry lookup failed (${response.status}); refusing to guess publication state`,
);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npmOptions = { stdio: 'inherit', shell: process.platform === 'win32' };
const staging = process.env.NPM_RELEASE_STAGING;
if (staging) {
	const candidate = spawnSync(
		npm,
		['pack', '.', '--ignore-scripts', '--pack-destination', staging],
		npmOptions,
	);
	assert.equal(candidate.status, 0, 'Could not pack a local release candidate');
}
const args = [
	'publish',
	'--access',
	'public',
	'--provenance',
	'--ignore-scripts',
	'--tag',
	channel,
];
// The CI runner is Linux; token auth can bootstrap, then npm uses the configured OIDC publisher.
const publish = spawnSync(npm, args, npmOptions);
process.exit(publish.status ?? 1);
