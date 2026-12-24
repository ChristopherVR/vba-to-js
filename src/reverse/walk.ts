// Questions the writers ask of a TypeScript subtree. Both walk with an explicit stack and a node
// budget, so a deeply nested input cannot overflow the call stack.
import type * as B from '@babel/types';

/** At most this many nodes are visited per question. */
const BUDGET = 1_000_000;

/** The child nodes of a node (not its location or comments). */
function children(o: Record<string, unknown>): unknown[] {
	const out: unknown[] = [];
	for (const [k, v] of Object.entries(o)) {
		if (k === 'loc' || k === 'leadingComments' || k === 'trailingComments' || k === 'innerComments')
			continue;
		if (v && typeof v === 'object') out.push(v);
	}
	return out;
}

/** Whether `node` mentions any of `names` as an identifier. */
export function mentions(node: unknown, names: ReadonlySet<string>): boolean {
	const stack: unknown[] = [node];
	let budget = BUDGET;
	while (stack.length > 0 && budget-- > 0) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as Record<string, unknown>;
		if (o.type === 'Identifier' && names.has(o.name as string)) return true;
		// `bounds.last` and `{ last: 1 }` name a member, no variable.
		if (/^(?:Optional)?MemberExpression$/.test(o.type as string) && !o.computed)
			stack.push(o.object);
		else if (o.type === 'ObjectProperty' && !o.computed) stack.push(o.value);
		else stack.push(...children(o));
	}
	return false;
}

/** Whether a loop body has a `continue` for this loop (not one of a nested loop or function). */
export function containsContinue(body: B.Statement): boolean {
	const stack: unknown[] = [body];
	let budget = BUDGET;
	while (stack.length > 0 && budget-- > 0) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as Record<string, unknown>;
		if (typeof o.type !== 'string') continue;
		if (o.type === 'ContinueStatement' && !o.label) return true;
		const nested =
			/^(For|ForOf|ForIn|While|DoWhile)Statement$/.test(o.type) || o.type.includes('Function');
		if (nested && n !== body) continue;
		stack.push(...children(o));
	}
	return false;
}
