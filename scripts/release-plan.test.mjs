import assert from 'node:assert/strict';
import { test } from 'node:test';
import { automaticTag, channelFor, mainRunStatus } from './release-plan.mjs';

const anchor = '902413773db6e1021817909461140c4488652fe6';
const source = 'a'.repeat(40);
const previous = 'b'.repeat(40);
const repo = { full_name: 'ChristopherVR/vba-to-js' };
const goodRun = {
	path: '.github/workflows/ci.yml',
	event: 'push',
	head_branch: 'main',
	head_sha: source,
	repository: repo,
	head_repository: repo,
	status: 'completed',
	conclusion: 'success',
};

test('assigns one stable patch version to each first-parent commit and rejects disconnected history', () => {
	assert.equal(automaticTag([source, previous, anchor]), 'v0.1.2');
	assert.equal(automaticTag([previous, anchor]), 'v0.1.1');
	assert.throws(() => automaticTag([source, previous]), /first-parent/);
	assert.throws(() => automaticTag([anchor]), /first-parent/);
});

test('only exact, same-repository successful main push CI authorizes an automatic release', () => {
	assert.equal(mainRunStatus(goodRun, source), 'success');
	assert.equal(
		mainRunStatus({ ...goodRun, status: 'in_progress', conclusion: null }, source),
		'pending',
	);
	for (const [field, value] of [
		['event', 'pull_request'],
		['event', 'workflow_dispatch'],
		['head_branch', 'compiler'],
		['head_sha', previous],
		['head_repository', { full_name: 'SomeoneElse/vba-to-js' }],
		['repository', { full_name: 'SomeoneElse/vba-to-js' }],
		['path', '.github/workflows/other.yml'],
		['conclusion', 'failure'],
		['conclusion', 'cancelled'],
	])
		assert.throws(() => mainRunStatus({ ...goodRun, [field]: value }, source), field);
});

test('late CI releases get a separate npm tag rather than downgrading latest', () => {
	assert.equal(channelFor('0.1.9', '0.1.10'), 'backfill');
	assert.equal(channelFor('0.1.10', '0.1.9'), 'latest');
	assert.equal(channelFor('0.1.10', '0.1.10'), 'latest');
	assert.equal(channelFor('0.1.10', '0.1.10-rc.1'), 'latest');
	assert.equal(channelFor('0.1.11-rc.1', '0.1.10'), 'next');
	assert.equal(channelFor('0.1.1', undefined), 'latest');
	assert.throws(() => channelFor('0.1.1', 'unparseable'));
});
