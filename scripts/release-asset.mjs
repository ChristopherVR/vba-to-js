import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const registry = 'https://registry.npmjs.org/vba-to-js';
const digest = (bytes) => 'sha512-' + createHash('sha512').update(bytes).digest('base64');

export async function releaseAsset({ version, source, local, request, sleep, attempts = 20 }) {
	const tarball = `${registry}/-/vba-to-js-${version}.tgz`;
	for (let attempt = 1; attempt <= attempts; attempt++) {
		const response = await request(`${registry}/${version}`);
		if (response.status !== 404) {
			assert(response.ok, `npm release metadata lookup failed (HTTP ${response.status})`);
			const published = await response.json();
			assert.equal(published.name, 'vba-to-js', 'Unexpected published package');
			assert.equal(published.version, version, 'Unexpected published version');
			assert.equal(published.gitHead, source, 'Published version belongs to a different commit');
			assert.equal(published.dist?.tarball, tarball, 'Unexpected published tarball URL');
			const expected = published.dist.integrity;
			assert(/^sha512-[A-Za-z0-9+/]{86}==$/.test(expected ?? ''), 'Missing npm SHA-512 integrity');
			if (local && digest(local) === expected) return local;
			for (; attempt <= attempts; attempt++) {
				const download = await request(tarball);
				if (download.status !== 404) {
					assert(download.ok, `npm release artifact download failed (HTTP ${download.status})`);
					const bytes = Buffer.from(await download.arrayBuffer());
					assert.equal(
						digest(bytes),
						expected,
						'Downloaded artifact does not match npm SHA-512 integrity',
					);
					return bytes;
				}
				if (attempt < attempts) await sleep(30_000);
			}
			break;
		}
		if (attempt < attempts) await sleep(30_000);
	}
	throw new Error('Published npm metadata or artifact is still unavailable after bounded retries.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [version, source, staging, destination] = process.argv.slice(2);
	assert(
		/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version ?? '') &&
			/^[a-f0-9]{40}$/.test(source ?? '') &&
			staging &&
			destination,
		'Invalid release artifact arguments',
	);
	const name = `vba-to-js-${version}.tgz`;
	const local = await readFile(join(staging, name)).catch((error) => {
		if (error.code !== 'ENOENT') throw error;
	});
	const bytes = await releaseAsset({
		version,
		source,
		local,
		request: (url) =>
			fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000) }),
		sleep: delay,
	});
	const final = join(destination, name);
	await writeFile(`${final}.part`, bytes);
	await rename(`${final}.part`, final);
}
