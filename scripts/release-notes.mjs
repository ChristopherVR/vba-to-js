import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const stableTag = /^v\d+\.\d+\.\d+$/;
const conventional =
	/^(?:feat|fix|perf|refactor|docs|ci|build|test)(?:\([A-Za-z0-9._/-]+\))?!?:\s+\S/;
const sensitive =
	/(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/|(?:api[\s_-]?key|password|secret|token)\s*[:=]|[A-Za-z0-9_+/.-]{32,})/i;

export function previousReleaseTag(history, tagRefs, published, current) {
	const available = new Set(published.filter((tag) => stableTag.test(tag) && tag !== current));
	const commits = new Map();
	for (const tag of available) {
		const commit = tagRefs.get(tag);
		if (commit && !commits.has(commit)) commits.set(commit, tag);
	}
	// The first commit in history is the exact release source, not a previous release.
	return history
		.slice(1)
		.map((commit) => commits.get(commit))
		.find(Boolean);
}

export function composeReleaseNotes(subjects, generated) {
	const selected = [
		...new Set(
			subjects
				.map((subject) => subject.trim())
				.filter(
					(subject) =>
						subject.length <= 160 &&
						conventional.test(subject) &&
						!sensitive.test(subject) &&
						!/[\p{Cc}\p{Cf}]/u.test(subject),
				),
		),
	];
	if (!selected.length) return generated.trim();
	// Code spans keep links, mentions, and Markdown punctuation as plain text.
	const changes = selected.slice(0, 20).map((subject) => {
		const code = subject.replaceAll(String.fromCharCode(96), "'");
		return '- ' + String.fromCharCode(96) + code + String.fromCharCode(96);
	});
	if (selected.length > 20) changes.push('- See the full changelog for more changes.');
	return ['## Changes from main', '', ...changes, '', generated.trim()].join('\n').trim();
}

function main(tag, destination) {
	if (!stableTag.test(tag) && !/^v\d+\.\d+\.\d+-[0-9A-Za-z.-]+$/.test(tag))
		throw new Error('Invalid release tag');
	const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
	const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
	const history = git('rev-list', '--first-parent', 'HEAD').split('\n');
	const refs = new Map(
		git('for-each-ref', '--format=%(refname:short) %(*objectname) %(objectname)', 'refs/tags')
			.split('\n')
			.filter(Boolean)
			.map((row) => {
				const [name, commit] = row.trim().split(/\s+/);
				return [name, commit];
			}),
	);
	const repo = process.env.GH_REPO;
	if (repo !== 'ChristopherVR/vba-to-js') throw new Error('Unexpected release repository');
	const released = gh(
		'api',
		'--paginate',
		'repos/' + repo + '/releases?per_page=100',
		'--jq',
		'.[] | select(.draft == false and .prerelease == false) | .tag_name',
	).split('\n');
	const previous = previousReleaseTag(history, refs, released, tag);
	const range = previous ? 'refs/tags/' + previous + '..HEAD' : 'HEAD';
	const subjects = git('log', '--first-parent', '--format=%s', '-100', range).split('\n');
	const request = [
		'api',
		'repos/' + repo + '/releases/generate-notes',
		'-f',
		'tag_name=' + tag,
		'-f',
		'target_commitish=' + history[0],
		'--jq',
		'.body',
	];
	if (previous) request.push('-f', 'previous_tag_name=' + previous);
	const generated = gh(...request);
	writeFileSync(destination, composeReleaseNotes(subjects, generated) + '\n');
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) main(process.argv[2], process.argv[3]);
