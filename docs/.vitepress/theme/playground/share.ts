// Playground links that carry their code: `#code=<base64url of the UTF-8 source>&macro=<name>`.
// Everything stays in the URL's hash, which browsers never send to a server.

/** The most source a link may carry, in characters, so a link stays usable. */
export const MAX_SHARED_SOURCE = 20_000;

function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
	const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
	return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** The hash of a link to the playground with this source (and macro). */
export function shareHash(source: string, macro?: string): string {
	const params = new URLSearchParams();
	params.set('code', toBase64Url(new TextEncoder().encode(source.slice(0, MAX_SHARED_SOURCE))));
	if (macro) params.set('macro', macro);
	return `#${params.toString()}`;
}

/** The source and macro a playground hash carries, or null when it carries none. */
export function readShareHash(hash: string): { source: string; macro: string | null } | null {
	const params = new URLSearchParams(hash.replace(/^#/, ''));
	const code = params.get('code');
	if (!code) return null;
	try {
		const source = new TextDecoder('utf-8', { fatal: true }).decode(fromBase64Url(code));
		return { source: source.slice(0, MAX_SHARED_SOURCE), macro: params.get('macro') };
	} catch {
		return null;
	}
}
