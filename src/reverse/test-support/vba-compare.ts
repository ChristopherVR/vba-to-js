// Test helper: how close a round-tripped VBA module (VBA to TypeScript to VBA) is to the original.
// - `exact`: the same tokens, ignoring whitespace, blank lines, line continuations and the casing
//   of keywords and names (VBA ignores all of these), with the same comments.
// - `equivalent`: the same program after normalising spellings VBA treats alike: a one-line `If`
//   and a block `If`, `Dim a, b` and two `Dim`s, `Call F(x)` and `F x`, `Next i` and `Next`,
//   `While ... Wend` and `Do While ... Loop`, `Select Case x` and an `If` chain on `x`, a `With`
//   on a variable and the variable written out, `Me.x` and `x`, an implicit and an explicit
//   `Public`/`Private`/`Variant`, ByVal and ByRef for a parameter the procedure never assigns,
//   an `Exit Sub` where the procedure ends anyway, redundant parentheses, literal spellings.
// - `different`: anything else.
import { parseModule, tokenize, type Token } from 'vba-interpreter/lang';

export type Closeness = 'exact' | 'equivalent' | 'different';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

const isObj = (v: Json | undefined): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** The comments of a module, trimmed, in order. */
function comments(source: string): string[] {
	return tokenize(source)
		.trivia.filter((t) => t.kind !== 'continuation')
		.map((t) => t.text.replace(/^(?:'|rem\b)/i, '').trim());
}

function tokenText(t: Token): string {
	if (t.kind === 'word') return t.text.toLowerCase();
	if (t.kind === 'number') return `n:${t.value}`;
	return t.kind === 'newline' ? '\n' : `${t.kind}:${t.text}`;
}

/** The tokens of a module without header lines, collapsing blank lines. */
function tokens(source: string): string[] {
	const out: string[] = [];
	for (const t of tokenize(source).tokens) {
		const text = tokenText(t);
		if (text === '\n' && (out.length === 0 || out.at(-1) === '\n')) continue;
		out.push(text);
	}
	while (out.at(-1) === '\n') out.pop();
	return out;
}

const DROP = new Set([
	'span',
	'text',
	'literalType',
	'radix',
	'suffix',
	'bracketed',
	'nextCounter',
	'sharedNext',
	'explicitCall',
	'explicitLet',
	'bigValue',
	'exact',
	'trivia',
	'attributes',
	'header',
]);

/** Whether a procedure body assigns the parameter `name`. */
function assigns(body: Json, name: string): boolean {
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

class Normaliser {
	constructor(
		private readonly enums: ReadonlySet<string>,
		/** The module's `Option Base`: an array bound without a lower bound starts there. */
		private readonly base: number,
	) {}

	/** A statement list: split declarations, drop tail exits, Select/With/While rewrites. */
	list(stmts: Json[], tail: boolean): Json[] {
		const out: Json[] = [];
		stmts.forEach((s, i) => {
			if (!isObj(s)) return;
			const last = tail && i === stmts.length - 1;
			if (s.kind === 'Exit' && last && ['Sub', 'Function', 'Property'].includes(String(s.target)))
				return;
			if (
				(s.kind === 'VariableDeclaration' || s.kind === 'ConstDeclaration') &&
				Array.isArray(s.declarators)
			) {
				for (const d of s.declarators) out.push(this.node({ ...s, declarators: [d] }, false));
				return;
			}
			if (
				s.kind === 'With' &&
				isObj(s.object) &&
				s.object.kind === 'Name' &&
				Array.isArray(s.body)
			) {
				out.push(...this.list(withExpanded(s.body, s.object) as Json[], last));
				return;
			}
			// On a variable or a literal (evaluated once either way), Select Case is an If chain.
			if (
				s.kind === 'SelectCase' &&
				isObj(s.subject) &&
				/^(Name|StringLiteral|NumberLiteral|BooleanLiteral)$/.test(String(s.subject.kind))
			) {
				out.push(this.node(selectAsIf(s), last));
				return;
			}
			if (s.kind === 'Erase' && Array.isArray(s.targets) && s.targets.length > 1) {
				for (const t of s.targets) out.push(this.node({ ...s, targets: [t] }, false));
				return;
			}
			if (s.kind === 'While') {
				out.push(
					this.node(
						{
							kind: 'DoLoop',
							condition: {
								kind: 'LoopCondition',
								mode: 'While',
								position: 'pre',
								expression: s.condition ?? null,
							},
							body: s.body ?? null,
						},
						false,
					),
				);
				return;
			}
			out.push(this.node(s, last));
		});
		return out;
	}

	node(n: Json, tail: boolean): Json {
		if (Array.isArray(n)) return n.map((x) => this.node(x, false));
		if (!isObj(n)) return n;
		switch (n.kind) {
			case 'Paren':
				return this.node(n.expression ?? null, false);
			case 'Unary':
				// `-1` is a literal of value -1 (a hex literal such as `&HFFFF` reads as one too).
				if (n.operator === '-' && isObj(n.operand) && n.operand.kind === 'NumberLiteral')
					return { kind: 'NumberLiteral', value: -Number(n.operand.value) };
				break;
			case 'CallOrIndex':
				if (Array.isArray(n.args) && n.args.length === 0) return this.node(n.target ?? null, false);
				// `c.Item(k)` is `c(k)`: Item is the default member of the collections VBA indexes.
				if (
					isObj(n.target) &&
					n.target.kind === 'MemberAccess' &&
					isObj(n.target.member) &&
					String(n.target.member.name).toLowerCase() === 'item' &&
					n.target.object
				)
					return this.node({ ...n, target: n.target.object }, false);
				break;
			case 'MemberAccess':
				if (isObj(n.object) && n.object.kind === 'Me')
					return this.node({ kind: 'Name', name: n.member ?? null }, false);
				if (
					isObj(n.object) &&
					n.object.kind === 'Name' &&
					isObj(n.object.name) &&
					this.enums.has(String(n.object.name.name).toLowerCase())
				)
					return this.node({ kind: 'Name', name: n.member ?? null }, false);
				break;
			case 'AsClause': {
				const t = isObj(n.type) ? String(n.type.name).toLowerCase() : '?';
				const fixed = n.fixedLength ? `*${JSON.stringify(this.node(n.fixedLength, false))}` : '';
				return `as:${n.isNew ? 'new ' : ''}${t}${fixed}`;
			}
			case 'ArrayBound':
				if (n.lower === null)
					return this.copy({ ...n, lower: { kind: 'NumberLiteral', value: this.base } }, false);
				break;
			case 'DictionaryAccess':
				// `c!key` is `c("key")`.
				return this.node(
					{
						kind: 'CallOrIndex',
						target: n.object ?? null,
						args: [
							{
								kind: 'Argument',
								value: { kind: 'StringLiteral', value: isObj(n.key) ? (n.key.name ?? '') : '' },
								name: null,
								byVal: false,
							},
						],
					},
					false,
				);
			case 'LoopCondition':
				// `While Not x` is `Until x`.
				if (
					n.mode === 'While' &&
					isObj(n.expression) &&
					n.expression.kind === 'Unary' &&
					n.expression.operator === 'Not'
				)
					return this.node(
						{ ...n, mode: 'Until', expression: n.expression.operand ?? null },
						false,
					);
				break;
			case 'NameRef':
				return { kind: 'NameRef', name: String(n.name).toLowerCase() };
			case 'Call':
				if (
					isObj(n.callee) &&
					n.callee.kind === 'CallOrIndex' &&
					Array.isArray(n.callee.args) &&
					(!Array.isArray(n.args) || n.args.length === 0)
				)
					return this.node({ ...n, callee: n.callee.target ?? null, args: n.callee.args }, false);
				break;
			case 'ProcedureDeclaration':
				return this.procedure(n);
			default:
				break;
		}
		return this.copy(n, tail);
	}

	/** A node's fields, normalised (without the rewrites by kind). */
	private copy(n: Obj, tail: boolean): Json {
		const out: Obj = {};
		for (const [k, v] of Object.entries(n)) {
			if (DROP.has(k) || k.endsWith('Span') || (n.kind === 'If' && k === 'form')) continue;
			if (k === 'scope' && v === null) continue;
			if ((k === 'body' || k === 'elseBody') && Array.isArray(v)) out[k] = this.list(v, tail);
			else if (k === 'branches' && Array.isArray(v))
				out[k] = v.map((b) =>
					isObj(b)
						? { ...(this.node(b, false) as Obj), body: this.list((b.body as Json[]) ?? [], tail) }
						: b,
				);
			else out[k] = this.node(v, false);
		}
		if (n.kind === 'VariableDeclaration' && out.scope === undefined) out.scope = 'Dim';
		if (out.scope === 'Friend') out.scope = 'Public';
		// `Do While True` is `Do`.
		if (
			n.kind === 'DoLoop' &&
			isObj(n.condition) &&
			n.condition.mode === 'While' &&
			isObj(n.condition.expression) &&
			n.condition.expression.kind === 'BooleanLiteral' &&
			n.condition.expression.value === true
		)
			out.condition = null;
		if (n.kind === 'Parameter' && out.passing === null) out.passing = 'ByRef';
		if (out.asClause === null || out.asClause === undefined) {
			if (n.kind === 'VariableDeclarator' || n.kind === 'Parameter') out.asClause = 'as:variant';
		}
		if (
			n.kind === 'ProcedureDeclaration' &&
			out.returnType === null &&
			(n.procedureKind === 'Function' || n.procedureKind === 'PropertyGet')
		)
			out.returnType = 'as:variant';
		// `Optional x As Long = 0`: the type's initial value is the default anyway.
		if (n.kind === 'Parameter' && isObj(out.defaultValue)) {
			const v = out.defaultValue.value;
			if (v === 0 || v === '' || v === false) out.defaultValue = null;
		}
		return out;
	}

	private procedure(n: Obj): Json {
		const body = Array.isArray(n.body) ? n.body : [];
		const params = (Array.isArray(n.parameters) ? n.parameters : []).map((p) => {
			if (!isObj(p) || !isObj(p.name)) return p;
			const name = String(p.name.name).toLowerCase();
			return assigns(body, name)
				? p
				: { ...p, passing: 'any', byVal: null, byRef: null, mechanism: null };
		});
		const out = this.copy(
			{ ...n, parameters: params, body: [], scope: n.scope ?? 'Public' },
			false,
		) as Obj;
		// Dim is procedure-scoped wherever it stands: compare declarations first, sorted.
		const listed = this.list(body, true);
		const decls: Json[] = [];
		const rest = withoutDeclarations(listed, decls);
		out.body = [...decls.map((d) => JSON.stringify(d)).sort(), ...(rest as Json[])];
		return out;
	}
}

/** Takes the `Dim` statements out of a normalised body (at any depth) into `decls`. */
function withoutDeclarations(n: Json, decls: Json[]): Json {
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
function withExpanded(body: Json[], subject: Obj): Json {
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
function selectAsIf(s: Obj): Json {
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

/** The module name line: the export format's, not part of the program. */
const withoutName = (source: string): string => source.replace(/^Attribute\s+VB_Name\s*=.*$/im, '');

/** The normalised program of a module, as JSON. */
export function canonical(source: string): string {
	const { module } = parseModule(withoutName(source));
	const enums = new Set<string>();
	for (const m of module.members)
		if (m.kind === 'EnumDeclaration') enums.add(m.name.name.toLowerCase());
	const option = module.members.find((m) => m.kind === 'OptionBase');
	const n = new Normaliser(enums, option?.kind === 'OptionBase' ? option.base : 0);
	const members = (module.members as unknown as Json[]).flatMap((m) => {
		if (!isObj(m)) return [m];
		if (m.kind === 'VariableDeclaration' && Array.isArray(m.declarators)) {
			// A module-level `Dim` is `Private`.
			const scope = m.scope === 'Dim' || !m.scope ? 'Private' : m.scope;
			return m.declarators.map((d) =>
				n.node({ ...m, declarators: [d], scope, keyword: scope }, false),
			);
		}
		if (m.kind === 'ConstDeclaration' && !m.scope)
			return [n.node({ ...m, scope: 'Private' }, false)];
		// Procedures, types, enums, events and declares are Public unless they say otherwise.
		if (
			!m.scope &&
			[
				'ProcedureDeclaration',
				'TypeDeclaration',
				'EnumDeclaration',
				'EventDeclaration',
				'DeclareStatement',
			].includes(String(m.kind))
		)
			return [n.node({ ...m, scope: 'Public' }, false)];
		return [n.node(m, false)];
	});
	// Attribute lines describe members wherever they stand: compare them as a set, first.
	const attributes = members
		.filter((m) => isObj(m) && m.kind === 'AttributeStatement')
		.map((m) => JSON.stringify(m))
		.sort();
	return JSON.stringify([
		attributes,
		members.filter((m) => !(isObj(m) && m.kind === 'AttributeStatement')),
	]);
}

/** How close `roundTripped` is to `original`. */
export function closeness(originalSource: string, roundTrippedSource: string): Closeness {
	const original = withoutName(originalSource);
	const roundTripped = withoutName(roundTrippedSource);
	const sameComments =
		JSON.stringify(comments(original)) === JSON.stringify(comments(roundTripped));
	if (sameComments && JSON.stringify(tokens(original)) === JSON.stringify(tokens(roundTripped)))
		return 'exact';
	return sameComments && canonical(original) === canonical(roundTripped)
		? 'equivalent'
		: 'different';
}
