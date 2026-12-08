import assert from 'node:assert/strict';
import test from 'node:test';
import { queueRelease } from './queue-release.mjs';

const tag = 'v0.2.16';
const sourceSha = 'a'.repeat(40);
const ciRunId = '54321';
const history = { id: 76, path: '.github/workflows/release.yml', state: 'active' };
const record = { head_sha: sourceSha, head_branch: tag, event: 'workflow_dispatch' };
const statusError = (status) => Object.assign(new Error(`HTTP ${status}`), { status });

function exercise(scenario, other = {}) {
	const sleeps = [];
	let checks = 0;
	let posts = 0;
	const result = queueRelease({
		tag,
		sourceSha,
		ciRunId,
		sleep: async (ms) => {
			sleeps.push(ms);
		},
		request: async (method, path, body) => {
			if (path === 'actions/workflows/release.yml') {
				if (other.metadataError) throw other.metadataError;
				return history;
			}
			if (method === 'GET') {
				assert.equal(
					path,
					`actions/workflows/76/runs?branch=${tag}&head_sha=${sourceSha}&event=workflow_dispatch`,
				);
				return { workflow_runs: scenario.runs?.(++checks) ?? [] };
			}
			assert.equal(path, 'actions/workflows/76/dispatches');
			assert.deepEqual(body, { ref: tag, inputs: { tag, ci_run_id: ciRunId } });
			scenario.dispatch(++posts);
		},
	});
	return { sleeps, counts: () => [checks, posts], result };
}

test('retries a fresh tag dispatch returning 404 after confirming workflow exists', async () => {
	const run = exercise({
		runs: () => [],
		dispatch: (n) => {
			if (n < 3) throw statusError(404);
		},
	});
	await run.result;
	assert.deepEqual(run.sleeps, [1000, 2000]);
	assert.deepEqual(run.counts(), [3, 3]);
});

test('avoids duplicate dispatch when exact-tag run materializes', async () => {
	const run = exercise({
		runs: (n) => (n === 1 ? [{ ...record, head_sha: 'b'.repeat(40) }] : [record]),
		dispatch: () => {
			throw statusError(404);
		},
	});
	await run.result;
	assert.deepEqual(run.counts(), [2, 1]);
});

test('bounds a persistently missing ref and surfaces the error', async () => {
	const run = exercise({
		runs: () => [],
		dispatch: () => {
			throw statusError(404);
		},
	});
	await assert.rejects(run.result, /HTTP 404/);
	assert.equal(
		run.sleeps.reduce((a, b) => a + b),
		31000,
	);
	assert.deepEqual(run.counts(), [6, 6]);
});

test('does not retry missing workflow metadata or authorization errors', async () => {
	const unexpected = () => {
		throw new Error('unexpected dispatch');
	};
	const missing = exercise({ dispatch: unexpected }, { metadataError: statusError(404) });
	await assert.rejects(missing.result, /HTTP 404/);
	assert.deepEqual(missing.counts(), [0, 0]);
	const forbidden = exercise({
		runs: () => [],
		dispatch: () => {
			throw statusError(403);
		},
	});
	await assert.rejects(forbidden.result, /HTTP 403/);
	assert.deepEqual(forbidden.counts(), [1, 1]);
	assert.deepEqual(forbidden.sleeps, []);
});

test('does not retry a permanent ref error or an ambiguous response', async () => {
	for (const error of [statusError(422), statusError(503), new Error('request timeout')]) {
		const run = exercise({
			runs: () => [],
			dispatch: () => {
				throw error;
			},
		});
		await assert.rejects(run.result, (candidate) => candidate === error);
		assert.deepEqual(run.counts(), [1, 1]);
		assert.deepEqual(run.sleeps, []);
	}
});
