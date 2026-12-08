import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout } from 'node:timers/promises';

const releaseBase = '902413773db6e1021817909461140c4488652fe6';
const repository = 'ChristopherVR/vba-to-js';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

export function automaticTag(firstParentHistory) {
	const distance = firstParentHistory.indexOf(releaseBase);
	assert(distance > 0, 'Source must descend from the v0.1.0 release on the first-parent chain');
	return `v0.1.${distance}`;
}

export function mainRunStatus(run, source) {
	assert.match(source, /^[a-f0-9]{40}$/);
	assert.equal(run.path, '.github/workflows/ci.yml');
	assert.equal(run.event, 'push');
	assert.equal(run.head_branch, 'main');
	assert.equal(run.repository?.full_name, repository);
	assert.equal(run.head_repository?.full_name, repository);
	assert.equal(run.head_sha, source);
	if (run.status !== 'completed') return 'pending';
	assert.equal(run.conclusion, 'success', 'The main push did not pass CI');
	return 'success';
}

const main = async () => {
	const tag = automaticTag(git('rev-list', '--first-parent', 'HEAD').split(/\r?\n/));
	const [mode] = process.argv.slice(2);
	if (mode === 'tag') {
		console.log(tag);
		return;
	}
	assert.equal(mode, 'prepare');
	const { CI_RUN_ID, RELEASE_TAG } = process.env;
	assert.match(CI_RUN_ID ?? '', /^[1-9][0-9]*$/);
	assert.equal(RELEASE_TAG, tag, 'Automatic release tag does not match the source history');
	const head = git('rev-parse', 'HEAD');
	assert.equal(
		git('rev-parse', `${tag}^{commit}`),
		head,
		'Release tag points to a different commit',
	);
	const endpoint = `repos/${repository}/actions/runs/${CI_RUN_ID}`;
	// The dispatch step is the final step of CI. Wait for its own completion before publication.
	for (let attempt = 0; attempt < 36; attempt++) {
		const run = JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' }));
		if (mainRunStatus(run, head) === 'success') {
			const path = new URL('../package.json', import.meta.url);
			const pkg = JSON.parse(readFileSync(path, 'utf8'));
			pkg.version = tag.slice(1);
			writeFileSync(path, `${JSON.stringify(pkg, null, '\t')}\n`);
			return;
		}
		await setTimeout(5_000);
	}
	throw new Error('The exact main CI run did not complete within three minutes');
};

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
	await main();

export function channelFor(version, latest) {
	const parse = (value) => {
		const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(value);
		assert(match, `Invalid release version: ${value}`);
		return { components: match.slice(1, 4).map(BigInt), prerelease: match[4] };
	};
	const candidate = parse(version);
	if (candidate.prerelease) return 'next';
	if (latest === undefined) return 'latest';
	const current = parse(latest);
	for (let i = 0; i < candidate.components.length; i++) {
		if (candidate.components[i] < current.components[i]) return 'backfill';
		if (candidate.components[i] > current.components[i]) return 'latest';
	}
	return 'latest';
}
