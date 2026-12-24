// Test helper: rewrites of a parsed VBA body into the spelling the comparison prefers, where
// VBA treats two spellings alike (a `With` on a variable, `Select Case` as an `If` chain,
// declarations anywhere in a procedure).
import { isObj, type Json, type Obj } from './vba-json';

/** Whether a procedure body assigns the parameter `name`. */
export function assigns(body: Json, name: string): boolean {
	let found = false;
	const visit = (n: Json): void => {
		if (found || !n || typeof n !== 'object') return;
		if (Array.isArray(n)) return n.forEach(visit);
		const t = n.target;
		if (
			(n.kind === 'Assignment' || n.kind === 'ReDim' || n.kind === 'MidAssignment') &&
			isObj(t) &&
			t.kind === 'Name' &&
			isObj(t.name) &&
			String(t.name.name).toLowerCase() === name
		)
			found = true;
		if (n.kind === 'For' || n.kind === 'ForEach') {
			const c = n.counter ?? n.element;
			if (isObj(c) && isObj(c.name) && String(c.name.name).toLowerCase() === name) found = true;
		}
		Object.values(n).forEach(visit);
	};
	visit(body);
	return found;
}

/** `Dim a()` of an array that a `ReDim a(n)` of the procedure declares too. */
export function isResized(declaration: Json, body: Json): boolean {
	if (!isObj(declaration) || !Array.isArray(declaration.declarators)) return false;
	const [only, ...more] = declaration.declarators;
	if (!isObj(only) || more.length > 0 || !isObj(only.dimensions) || !isObj(only.name)) return false;
	const { bounds } = only.dimensions;
	if (!Array.isArray(bounds) || bounds.length > 0 || only.asClause !== 'as:variant') return false;
	const name = JSON.stringify(only.name);
	let found = false;
	const visit = (n: Json): void => {
		if (Array.isArray(n)) return n.forEach(visit);
		// Statements are compared as text.
		if (typeof n === 'string' && n.includes('"ReDim"')) return visit(JSON.parse(n) as Json);
		if (!isObj(n)) return;
		if (n.kind === 'ReDim') found ||= JSON.stringify(n.clauses).includes(name);
		Object.values(n).forEach(visit);
	};
	visit(body);
	return found;
}

/** Takes the `Dim` statements out of a normalised body (at any depth) into `decls`. */
export function withoutDeclarations(n: Json, decls: Json[]): Json {
	if (Array.isArray(n)) {
		return n
			.filter(
				(s) =>
					!(
						isObj(s) &&
						s.kind === 'VariableDeclaration' &&
						s.keyword !== 'Static' &&
						(decls.push(s), true)
					),
			)
			.map((s) => withoutDeclarations(s, decls));
	}
	if (!isObj(n)) return n;
	const out: Obj = {};
	for (const [k, v] of Object.entries(n)) out[k] = withoutDeclarations(v, decls);
	return out;
}

/** `With x` on a variable: its `.m` accesses written as `x.m`. */
export function withExpanded(body: Json[], subject: Obj): Json {
	const visit = (n: Json): Json => {
		if (Array.isArray(n)) return n.map(visit);
		if (!isObj(n)) return n;
		if (n.kind === 'With') return { ...n, object: visit(n.object ?? null) };
		if (n.kind === 'MemberAccess' && n.object === null) return { ...n, object: subject };
		const out: Obj = {};
		for (const [k, v] of Object.entries(n)) out[k] = visit(v);
		return out;
	};
	return visit(body);
}

/** `Select Case x` as the `If` chain the translator writes for it. */
export function selectAsIf(s: Obj): Json {
	const subject = s.subject ?? null;
	const test = (t: Json): Json => {
		if (!isObj(t)) return t;
		if (t.kind === 'CaseRange')
			return {
				kind: 'Binary',
				operator: 'And',
				left: { kind: 'Binary', operator: '>=', left: subject, right: t.from ?? null },
				right: { kind: 'Binary', operator: '<=', left: subject, right: t.to ?? null },
			};
		if (t.kind === 'CaseIs')
			return { kind: 'Binary', operator: t.operator ?? '=', left: subject, right: t.value ?? null };
		return { kind: 'Binary', operator: '=', left: subject, right: t.value ?? null };
	};
	const cases = Array.isArray(s.cases) ? s.cases : [];
	const branches = cases.map((c) => {
		const tests = isObj(c) && Array.isArray(c.tests) ? c.tests.map(test) : [];
		const condition = tests
			.slice(1)
			.reduce<Json>(
				(a, b) => ({ kind: 'Binary', operator: 'Or', left: a, right: b }),
				tests[0] ?? null,
			);
		return { kind: 'IfBranch', condition, body: isObj(c) ? (c.body ?? []) : [] };
	});
	return { kind: 'If', branches, elseBody: s.elseBody ?? null };
}
