import assert from 'node:assert/strict';
import test from 'node:test';
import { composeReleaseNotes, previousReleaseTag } from './release-notes.mjs';

test('uses the previous published stable tag on first-parent history only', () => {
	const history = ['source', 'near', 'anchor', 'old'];
	const refs = new Map([
		['v0.2.16', 'future'],
		['v0.2.15', 'source'],
		['v0.2.14', 'near'],
		['v0.2.13-beta', 'near'],
		['v0.2.12', 'sidebranch'],
		['v0.2.11', 'anchor'],
		['v0.2.10', 'old'],
	]);
	assert.equal(
		previousReleaseTag(
			history,
			refs,
			['v0.2.16', 'v0.2.15', 'v0.2.13-beta', 'v0.2.12', 'v0.2.11', 'v0.2.10'],
			'v0.2.15',
		),
		'v0.2.11',
	);
	assert.equal(previousReleaseTag(history, refs, [], 'v0.2.15'), undefined);
});

test('renders bounded subject-only changes and keeps GitHub notes', () => {
	const github = '## What’s Changed\n\n* Existing pull request summary\n\n**Full Changelog**: link';
	const changes = [
		'fix(runtime): preserve @literal text and [brackets]',
		'fix(runtime): preserve @literal text and [brackets]',
		'wip: do not show',
		'docs: password=example',
		'docs: reference https://example.invalid',
		'ci: disallow\nnew line',
		...Array.from({ length: 25 }, (_, i) => 'fix: example ' + i),
	];
	const notes = composeReleaseNotes(changes, github);
	assert.equal(notes.split('\n').filter((line) => line.startsWith('-')).length, 21);
	assert.equal(notes.split('@literal').length - 1, 1);
	assert(!notes.includes('password'));
	assert(!notes.includes('example.invalid'));
	assert(!notes.includes('new line'));
	assert(notes.includes(github));
	assert.equal(composeReleaseNotes(['wip: no'], github), github);
});
