import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export async function queueRelease({ request, sleep, tag, sourceSha, ciRunId }) {
	const workflow = await request('GET', 'actions/workflows/release.yml');
	if (
		!Number.isSafeInteger(workflow.id) ||
		workflow.state !== 'active' ||
		workflow.path !== '.github/workflows/release.yml'
	) {
		throw new Error('The expected release workflow is not active.');
	}

	const endpoint = `actions/workflows/${workflow.id}`;
	const runFilters = new URLSearchParams({
		branch: tag,
		head_sha: sourceSha,
		event: 'workflow_dispatch',
	});
	for (const wait of [0, 1_000, 2_000, 4_000, 8_000, 16_000]) {
		if (wait) await sleep(wait);
		const { workflow_runs } = await request('GET', `${endpoint}/runs?${runFilters}`);
		if (
			workflow_runs.some(
				(run) =>
					run.head_sha === sourceSha &&
					run.head_branch === tag &&
					run.event === 'workflow_dispatch',
			)
		) {
			console.log(`Release workflow already queued for ${tag}.`);
			return;
		}

		try {
			await request('POST', `${endpoint}/dispatches`, {
				ref: tag,
				inputs: { tag, ci_run_id: ciRunId },
			});
			console.log(`Queued release workflow for ${tag}.`);
			return;
		} catch (error) {
			if (error.status !== 404 || wait === 16_000) throw error;
			console.warn(`GitHub cannot resolve ${tag} for dispatch yet (HTTP 404); will recheck.`);
		}
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [tag] = process.argv.slice(2);
	const { GH_REPO, GH_TOKEN, CI_RUN_ID: ciRunId, SOURCE_SHA: sourceSha } = process.env;
	if (
		!/^v\d+\.\d+\.\d+$/.test(tag ?? '') ||
		!/^[a-f0-9]{40}$/.test(sourceSha ?? '') ||
		!/^\d+$/.test(ciRunId ?? '') ||
		!/^[\w.-]+\/[\w.-]+$/.test(GH_REPO ?? '') ||
		!GH_TOKEN
	) {
		throw new Error('Invalid CI release inputs.');
	}
	const request = async (method, endpoint, body) => {
		const response = await fetch(`https://api.github.com/repos/${GH_REPO}/${endpoint}`, {
			method,
			headers: {
				Accept: 'application/vnd.github+json',
				Authorization: `Bearer ${GH_TOKEN}`,
				'Content-Type': 'application/json',
				'X-GitHub-Api-Version': '2022-11-28',
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(15_000),
		});
		if (!response.ok) {
			throw Object.assign(new Error(`${method} ${endpoint} returned HTTP ${response.status}.`), {
				status: response.status,
			});
		}
		if (method === 'GET') return response.json();
	};
	await queueRelease({ request, sleep: delay, tag, sourceSha, ciRunId });
}
