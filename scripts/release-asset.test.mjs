import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { releaseAsset } from './release-asset.mjs';

const version = '0.1.27';
const source = 'a'.repeat(40);
const archive = Buffer.from('published release file');
const tarball = `https://registry.npmjs.org/vba-to-js/-/vba-to-js-${version}.tgz`;
const metadata = {
	name: 'vba-to-js',
	version,
	gitHead: source,
	dist: {
		tarball,
		integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64'),
	},
};
const missing = () => new Response(null, { status: 404 });
const exercise = (options = {}) => {
	const requests = [];
	const sleeps = [];
	const result = releaseAsset({
		version,
		source,
		attempts: 3,
		local: options.local,
		request: async (url) => {
			requests.push(url);
			if (url === tarball) return options.tarball?.() ?? new Response(archive);
			assert.equal(url, `https://registry.npmjs.org/vba-to-js/${version}`);
			return options.metadata?.() ?? Response.json(metadata);
		},
		sleep: async (ms) => {
			sleeps.push(ms);
		},
	});
	return { result, requests, sleeps };
};

test('matching local candidate removes the CDN tarball dependency', async () => {
	const run = exercise({ local: archive, tarball: missing });
	assert.deepEqual(await run.result, archive);
	assert.equal(run.requests.length, 1);
});

test('different local candidate falls back to official raw archive', async () => {
	const run = exercise({ local: Buffer.from('different compressed bytes') });
	assert.deepEqual(await run.result, archive);
	assert.equal(run.requests.at(-1), tarball);
});

test('pre-existing release waits for raw archive visibility without regenerating it', async () => {
	let attempts = 0;
	const run = exercise({ tarball: () => (++attempts < 2 ? missing() : new Response(archive)) });
	assert.deepEqual(await run.result, archive);
	assert.deepEqual(run.sleeps, [30000]);
});

test('waits for version metadata before accepting even a local candidate', async () => {
	let attempts = 0;
	const run = exercise({
		local: archive,
		metadata: () => (++attempts < 2 ? missing() : Response.json(metadata)),
	});
	assert.deepEqual(await run.result, archive);
	assert.deepEqual(run.sleeps, [30000]);
	assert.ok(!run.requests.includes(tarball));
});

test('rejects wrong commit, registry pointer, and corrupt archive', async () => {
	await assert.rejects(
		exercise({ metadata: () => Response.json({ ...metadata, gitHead: 'wrong' }) }).result,
		/different commit/,
	);
	await assert.rejects(
		exercise({
			metadata: () =>
				Response.json({
					...metadata,
					dist: { ...metadata.dist, tarball: 'https://example.test/' },
				}),
		}).result,
		/Unexpected published tarball URL/,
	);
	await assert.rejects(
		exercise({ tarball: () => new Response('wrong content') }).result,
		/does not match npm SHA-512/,
	);
});

test('bounds unavailable tarballs and surfaces permanent metadata failures immediately', async () => {
	const absent = exercise({ tarball: missing });
	await assert.rejects(absent.result, /bounded retries/);
	assert.deepEqual(absent.sleeps, [30000, 30000]);
	const failed = exercise({ metadata: () => new Response(null, { status: 403 }) });
	await assert.rejects(failed.result, /HTTP 403/);
	assert.deepEqual(failed.sleeps, []);
});
