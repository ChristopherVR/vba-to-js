// `fetch(url, { method, headers, body })` as one request the support module makes and waits for. What
// a request cannot take over (a signal, a stream, a mode) keeps the refusal.
import type * as B from '@babel/types';
import { ownNamesOf } from './globals';
import type { Project } from './files';
import { find, keyName, rewrite } from './rewrite';
import { support, typeRef } from './support-call';

/** Options that change nothing a request made by VBA does. */
const TAKEN = new Set(['method', 'headers', 'body']);
const IDLE = new Set([
	'cache',
	'credentials',
	'mode',
	'referrer',
	'referrerPolicy',
	'keepalive',
	'priority',
]);

export function fetches(project: Project): void {
	for (const file of project.files) {
		const own = ownNamesOf(file);
		const response = !own.has('Response');
		if (own.has('fetch')) continue;
		rewrite(file.program, (n) => {
			if (n.type === 'TSTypeReference' && n.typeName.type === 'Identifier')
				return response && n.typeName.name === 'Response' ? typeRef(' Response') : undefined;
			if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier') return;
			if (n.callee.name !== 'fetch' || !n.arguments.length || n.arguments.length > 2) return;
			const [url, options] = n.arguments as B.Expression[];
			const given = options ? usable(options, file.program) : [];
			if (!url || !given) return;
			project.note(
				file,
				n,
				'fetch is a request of MSXML2.ServerXMLHTTP (Windows only) that VBA waits for: it keeps no cookies and Excel does not respond until the answer is there',
			);
			return support('Fetch', [url, ...given], typeRef(' Response'));
		});
	}
}

/** The options of a request, or null when one of them has no VBA form. */
function usable(options: B.Expression, program: B.Program): B.Expression[] | null {
	if (options.type === 'Identifier') return held(options.name, program) ? [options] : null;
	if (options.type !== 'ObjectExpression') return null;
	const properties = options.properties.filter(
		(p) => !IDLE.has((p.type !== 'SpreadElement' && keyName(p)) || ''),
	);
	const known = properties.every((p) => p.type === 'ObjectProperty' && TAKEN.has(keyName(p) ?? ''));
	return known ? [{ ...options, properties }] : null;
}

/** Whether a name is only ever an object literal of options a request can take over. */
function held(name: string, program: B.Program): boolean {
	const made = find(
		program,
		(n): n is B.VariableDeclarator =>
			n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.id.name === name,
	);
	const { init } = made[0] ?? {};
	if (made.length !== 1 || init?.type !== 'ObjectExpression') return false;
	// Every mention but the declaration is an argument of fetch, so nothing adds to the object.
	const mentions = find(
		program,
		(n): n is B.Identifier => n.type === 'Identifier' && n.name === name,
	);
	let given = 0;
	rewrite(program, (n) => {
		if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier') return;
		const [, options] = n.arguments;
		if (/^(?:fetch| support Fetch)$/.test(n.callee.name) && options?.type === 'Identifier')
			given += options.name === name ? 1 : 0;
	});
	return (
		given === mentions.length - 1 &&
		init.properties.every((p) => p.type === 'ObjectProperty' && TAKEN.has(keyName(p) ?? ''))
	);
}
