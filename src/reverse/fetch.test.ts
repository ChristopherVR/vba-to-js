// `fetch` as a request the support module makes: run against a request object of the test's own, so
// that nothing leaves the machine.
import { createInterpreter } from 'vba-interpreter';
import { EMPTY, vLng, vStr, type VbaObject } from 'vba-interpreter/runtime';
import { expect, it } from 'vitest';
import { reverseModules } from './index';

/** Answers `/missing` with 404, fails for `/down` and echoes everything else. */
function request(log: string[]): VbaObject {
	let [method, url, body] = ['', '', ''];
	const headers: string[] = [];
	const plain = (args: readonly unknown[]): string[] =>
		args.map((a) => String((a as { v: unknown }).v));
	const call = (name: string, args: readonly unknown[]) => {
		const given = plain(args);
		switch (name.toLowerCase()) {
			case 'open':
				[method = '', url = ''] = given;
				return EMPTY;
			case 'setrequestheader':
				headers.push(given.join('='));
				return EMPTY;
			case 'send':
				body = given[0] ?? '';
				log.push([method, url, ...headers, body].join(' '));
				if (url.endsWith('/down')) throw new Error('unreachable');
				return EMPTY;
			case 'status':
				return vLng(url.endsWith('/missing') ? 404 : 200);
			case 'responsetext':
				return vStr(JSON.stringify({ method, items: [1, 2] }));
			case 'getallresponseheaders':
				return vStr('Content-Type: application/json\r\nX-Test: yes\r\n');
			default:
				throw new Error(name);
		}
	};
	return {
		typeName: () => 'ServerXMLHTTP60',
		get: call,
		call,
		let: () => undefined,
		set: () => undefined,
	} as VbaObject;
}

async function run(source: string): Promise<{ printed: string[]; sent: string[]; error: unknown }> {
	const { modules, diagnostics } = reverseModules([{ fileName: 'Web.ts', source }]);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const printed: string[] = [];
	const sent: string[] = [];
	const program = createInterpreter({
		modules: modules.map((m) => ({ name: m.name, kind: m.kind, source: m.code })),
		session: {
			debug: { print: (line) => printed.push(line) },
			platform: { name: 'test', objects: { 'MSXML2.ServerXMLHTTP.6.0': () => request(sent) } },
		},
	});
	try {
		const result = await program.run('Web.main');
		return { printed, sent, error: result.ok ? null : result.error?.description };
	} finally {
		program.dispose();
	}
}

it('waits for an answer and reads its status, headers and JSON', async () => {
	const { printed, sent, error } = await run(`
export async function main(): Promise<void> {
	const r = await fetch('http://test/a');
	console.log(r.status, r.ok, r.headers.get('x-test'), r.headers.get('no'), r.headers.has('X-Test'));
	const data = await r.json();
	console.log(data.method, data.items.length);
	const lost = await fetch('http://test/missing');
	console.log(lost.ok, (await lost.text()).length > 0);
}`);
	expect(error).toBeNull();
	expect(printed).toEqual(['200 true yes null true', 'GET 2', 'false true']);
	expect(sent).toEqual(['GET http://test/a ', 'GET http://test/missing ']);
});

it('sends a method, headers and a body', async () => {
	const { sent, error } = await run(`
export async function main(): Promise<void> {
	const options = { method: 'post', headers: { 'X-Id': '7' }, body: 'hi' };
	await fetch('http://test/a', options);
}`);
	expect(error).toBeNull();
	expect(sent).toEqual(['POST http://test/a Content-Type=text/plain;charset=UTF-8 X-Id=7 hi']);
});

it('rejects when the server cannot be reached, and goes on with then in the order of a promise', async () => {
	const { printed, error } = await run(`
export async function main(): Promise<void> {
	try {
		await fetch('http://test/down');
	} catch (e) {
		console.log((e as Error).message);
	}
	const later = fetch('http://test/a').then((r) => r.text()).then((t) => console.log('text', t.length > 0));
	console.log('first');
	await later;
	await fetch('http://test/down').catch((e: Error) => console.log('caught', e.message));
}`);
	expect(error).toBeNull();
	expect(printed).toEqual(['fetch failed', 'first', 'text true', 'caught fetch failed']);
});
