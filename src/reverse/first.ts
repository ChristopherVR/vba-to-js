// `vbFirst(Next(), (next) => Take(n, next))` is one statement or expression of VBA, which
// evaluates `Next()` first by itself: the values are put back where their names stand.
import type * as B from '@babel/types';
import { isHelpersSource } from './file-header';

type Any = Record<string, unknown> & { type: string };

const isNode = (n: unknown): n is Any =>
	typeof n === 'object' && n !== null && typeof (n as Any).type === 'string';

const isSkipped = (key: string): boolean => key === 'loc' || key.endsWith('Comments');

/** The nodes directly in `node`, with a way to replace each. */
function* children(node: Any): Iterable<[child: Any, replace: (by: Any) => void]> {
	for (const [key, value] of Object.entries(node)) {
		if (isSkipped(key)) continue;
		if (isNode(value)) yield [value, (by) => (node[key] = by)];
		else if (Array.isArray(value))
			for (const [i, item] of value.entries())
				if (isNode(item)) yield [item, (by) => (value[i] = by)];
	}
}

/** `n` and `n.value`, where `n` is a cell. */
const isVariable = (e: Any): boolean =>
	e.type === 'Identifier' ||
	(e.type === 'MemberExpression' &&
		!e['computed'] &&
		isNode(e['object']) &&
		e['object'].type === 'Identifier' &&
		(e['property'] as Any)['name'] === 'value');

/** What the call stands for, or undefined when it is not written as the translator does. */
function restored(e: B.CallExpression): Any | undefined {
	const rest = e.arguments.at(-1);
	const values = e.arguments.slice(0, -1);
	if (
		rest?.type !== 'ArrowFunctionExpression' ||
		rest.async ||
		rest.body.type === 'BlockStatement' ||
		rest.params.length !== values.length ||
		values.some((v) => v.type === 'SpreadElement')
	)
		return undefined;
	const byName = new Map<string, Any>();
	for (const [i, p] of rest.params.entries()) {
		if (p.type !== 'Identifier') return undefined;
		byName.set(p.name, values[i] as unknown as Any);
	}
	const holder: Any = { type: 'Holder', body: rest.body as unknown as Any };
	const used = new Set<string>();
	const stack: Any[] = [holder];
	for (let node = stack.pop(); node; node = stack.pop()) {
		for (const [child, replace] of children(node)) {
			const isKey =
				(node['property'] === child || node['key'] === child) && node['computed'] === false;
			const name = child.type === 'Identifier' && !isKey ? (child['name'] as string) : '';
			const value = byName.get(name);
			if (!value) {
				stack.push(child);
				continue;
			}
			// A value used twice would be evaluated twice.
			if (used.has(name)) return undefined;
			used.add(name);
			replace(value);
		}
	}
	// (A variable that is handed on by its address was read for nothing.)
	const isDone = [...byName].every(([name, value]) => used.has(name) || isVariable(value));
	return isDone ? (holder['body'] as Any) : undefined;
}

/** Puts back what every `vbFirst` of a module evaluates first. */
export function restoreOrder(program: B.Program, helpersModule: string): void {
	const names = new Set<string>();
	for (const s of program.body)
		if (s.type === 'ImportDeclaration' && isHelpersSource(s.source.value, helpersModule))
			for (const i of s.specifiers)
				if (
					i.type === 'ImportSpecifier' &&
					i.imported.type === 'Identifier' &&
					i.imported.name === 'vbFirst'
				)
					names.add(i.local.name);
	if (names.size === 0) return;
	const stack: Any[] = [program as unknown as Any];
	for (let node = stack.pop(); node; node = stack.pop())
		for (const [child, replace] of children(node)) {
			let at = child;
			while (at.type === 'CallExpression') {
				const e = at as unknown as B.CallExpression;
				if (e.callee.type !== 'Identifier' || !names.has(e.callee.name)) break;
				const out = restored(e);
				if (!out) break;
				at = out;
			}
			if (at !== child) replace(at);
			stack.push(at);
		}
}
