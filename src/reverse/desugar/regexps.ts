// How the program uses regular expressions, which decides what one is in VBA: a VBScript.RegExp, or
// the support module's own (support-pattern.ts), whose `lastIndex` moves on as TypeScript's does.
// It is the same for the whole program, as an expression can go anywhere in it. This pass also turns
// `while ((m = r.exec(s)) !== null)` into a loop over `s.matchAll(r)` where nothing can tell.
import type * as B from '@babel/types';
import { beyondFlags, patternOf } from '../substitutes/regexp-pattern';
import type { Project } from './files';
import { find, isFunction, rewrite, typed } from './rewrite';

export interface RegexpForms {
	/** The program has regular expressions. */
	readonly used?: boolean;
	/** Regular expressions are the support module's own, not VBScript.RegExp objects. */
	readonly own?: boolean;
	/** The program reads the position of a match, so a match is a Dictionary, not an array. */
	readonly places?: boolean;
}

const STRING_METHODS = ['match', 'matchAll', 'search', 'replace', 'replaceAll', 'split'];

/** What a VBScript.RegExp has too. */
const SHARED = ['source', 'global', 'ignoreCase', 'multiline'];

const OWN = ['lastIndex', 'flags', 'sticky', 'unicode', 'dotAll', 'hasIndices', 'unicodeSets'];

type Made = B.RegExpLiteral | B.NewExpression | B.CallExpression;

const isMade = (n: B.Node): n is Made =>
	n.type === 'RegExpLiteral' ||
	((n.type === 'NewExpression' || n.type === 'CallExpression') &&
		n.callee.type === 'Identifier' &&
		n.callee.name === 'RegExp');

/** `/a+/g` or `new RegExp('a+', 'g')`: its pattern and flags, null for what is not written out. */
export function writtenPattern(e: B.Node): { pattern: string | null; flags: string | null } | null {
	if (e.type === 'RegExpLiteral') return { pattern: e.pattern, flags: e.flags };
	if (e.type !== 'NewExpression' && e.type !== 'CallExpression') return null;
	const [pattern, flags] = e.arguments;
	if (pattern?.type === 'RegExpLiteral')
		return {
			pattern: pattern.pattern,
			flags: !flags ? pattern.flags : flags.type === 'StringLiteral' ? flags.value : null,
		};
	return {
		pattern: pattern?.type === 'StringLiteral' ? pattern.value : null,
		flags: !flags ? '' : flags.type === 'StringLiteral' ? flags.value : null,
	};
}

const nameOf = (n: B.Node | null | undefined, computed = false): string | null =>
	n?.type === 'Identifier' && !computed ? n.name : n?.type === 'StringLiteral' ? n.value : null;

const isMember = (n: B.Node | null): n is B.MemberExpression =>
	/^(?:Optional)?MemberExpression$/.test(n?.type ?? '');

/** Finds the forms; `least` are those an earlier try at the program turned out to need. */
export function regexpForms(project: Project, least: RegexpForms): RegexpForms {
	const forms = formsOf(project, least);
	matchForms(project, forms);
	return forms;
}

/** Names the type of the matches that have their position too, which are Dictionaries. */
export function matchForms(project: Project, forms: RegexpForms): void {
	if (!forms.own && !forms.places) return;
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type === 'Identifier' && n.name === ' RegExpMatch') n.name = ' RegExpPlace';
		});
}

function formsOf(project: Project, least: RegexpForms): RegexpForms {
	const programs = project.files.map((f) => f.program);
	const made = programs.flatMap((p) => find(p, isMade));
	const texts = programs.some(
		(p) =>
			find(p, isMember).some((m) => ['match', 'matchAll'].includes(nameOf(m.property) ?? '')) ||
			find(p, (n): n is B.TSTypeReference => n.type === 'TSTypeReference').some(
				(t) => t.typeName.type === 'Identifier' && t.typeName.name === ' RegExp',
			),
	);
	if (!made.length && !texts) return {};
	for (const p of programs) {
		matchVariables(p);
		matchLoops(p, programs);
	}
	let own = least.own === true;
	let places = false;
	let steps = false;
	for (const m of made) {
		const { pattern, flags } = writtenPattern(m) ?? { pattern: null, flags: null };
		if (flags === null || beyondFlags(flags) || (pattern === null && /[us]/.test(flags)))
			own = true;
		else if (pattern !== null) {
			const p = patternOf(pattern, flags);
			if (typeof p !== 'string' && p.beyond) own = true;
		}
	}
	// (`new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[^/]+)'))`: no VBScript.RegExp takes that.)
	const isBuilt = made.some((m) => (writtenPattern(m)?.pattern ?? null) === null);
	if (isBuilt && programs.some(writesGroups)) own = true;
	places = programs.some(printsMatch);
	for (const p of programs)
		rewrite(p, (n) => {
			if (isMember(n)) {
				const name = nameOf(n.property, n.computed) ?? '';
				if (OWN.includes(name)) own = true;
				if (['index', 'input', 'indices'].includes(name)) places = true;
				if (name === 'indices') own = true;
				if (['exec', 'test'].includes(name) && !isMade(n.object)) steps = true;
			}
			if (n.type === 'ObjectPattern')
				for (const q of n.properties) {
					const name = q.type === 'ObjectProperty' ? (nameOf(q.key) ?? '') : '';
					if (['index', 'input'].includes(name)) places = true;
					if (['indices', 'groups'].includes(name)) own = true;
				}
		});
	return { used: true, own: own || (steps && programs.some((p) => movesOn(p, programs))), places };
}

/** Whether a text of the program has a piece of a pattern that only the own engine takes. */
function writesGroups(program: B.Program): boolean {
	const isPiece = (n: B.Node): n is B.Node => {
		if (n.type === 'StringLiteral') return BEYOND.test(n.value);
		return n.type === 'TemplateElement' && BEYOND.test(n.value.cooked ?? n.value.raw);
	};
	return find(program, isPiece).length > 0;
}

const BEYOND = /\(\?<|\\k<|\\p\{/i;

/** `console.log(m)` of what `exec` found, which prints where it is too. */
function printsMatch(program: B.Program): boolean {
	const isFound = (n: B.Node | null | undefined): boolean =>
		n?.type === 'CallExpression' && isMember(n.callee) && nameOf(n.callee.property) === 'exec';
	const names = new Set(
		find(program, (n): n is B.VariableDeclarator => n.type === 'VariableDeclarator').flatMap((v) =>
			v.id.type === 'Identifier' && isFound(v.init) ? [v.id.name] : [],
		),
	);
	return find(program, (n): n is B.CallExpression => n.type === 'CallExpression').some(
		({ callee, arguments: args }) =>
			isMember(callee) &&
			callee.object.type === 'Identifier' &&
			callee.object.name === 'console' &&
			args.some((a) => isFound(a) || (a.type === 'Identifier' && names.has(a.name))),
	);
}

/** Whether a global expression gets where `exec` or `test` would go on with it. */
function movesOn(program: B.Program, programs: readonly B.Program[]): boolean {
	let found = false;
	rewrite(program, (n, parent, key) => {
		if (!isMade(n)) return;
		if (!writtenPattern(n)?.flags?.includes('g') || !parent) return;
		if (isPlainUse(parent, n, key)) return;
		if (
			parent.type === 'VariableDeclarator' &&
			parent.id.type === 'Identifier' &&
			usesOf(programs, parent.id.name).plain
		)
			return;
		found = true;
	});
	return found;
}

/** `s.match(r)` and `r.source`: neither tells where the expression has got to. */
function isPlainUse(parent: B.Node, n: B.Node, key: string): boolean {
	if (key === 'object' && isMember(parent))
		return SHARED.includes(nameOf(parent.property) ?? '') || isMade(n);
	return (
		parent.type === 'CallExpression' &&
		parent.arguments[0] === n &&
		isMember(parent.callee) &&
		STRING_METHODS.includes(nameOf(parent.callee.property) ?? '')
	);
}

/** What the uses of a name in the program are, other than its declaration. */
interface Uses {
	/** Whether none of them can tell where the expression has got to. */
	readonly plain: boolean;
	/** The flags of the expression that every declaration of the name gives it. */
	readonly flags: string | null;
}

function usesOf(
	programs: readonly B.Program[],
	name: string,
	known: (n: B.Node) => boolean = () => false,
): Uses {
	let plain = true;
	let flags: string | null = null;
	const spaces = programs.some(
		(p) =>
			find(p, (n): n is B.ImportNamespaceSpecifier => n.type === 'ImportNamespaceSpecifier')
				.length > 0,
	);
	for (const program of programs)
		rewrite(program, (n, parent, key) => {
			if (n.type !== 'Identifier' || n.name !== name || !parent || known(n)) return;
			if (parent.type === 'VariableDeclarator' && key === 'id') {
				const own = parent.init && isMade(parent.init) ? writtenPattern(parent.init)?.flags : null;
				if (own == null || (flags !== null && flags !== own)) plain = false;
				flags = own ?? null;
				return;
			}
			// A parameter of the same name is another variable.
			if (key === 'params' || parent.type === 'TSParameterProperty') return;
			if (key === 'property' && isMember(parent) && !parent.computed) {
				// `rules.WORD` of another module; `this.word` is no variable.
				if (spaces && parent.object.type === 'Identifier') plain = false;
				return;
			}
			if (key === 'key' && !(parent as { computed?: boolean }).computed) return;
			if (parent.type === 'ImportSpecifier' || parent.type === 'ExportSpecifier') {
				const other = parent.type === 'ImportSpecifier' ? parent.imported : parent.exported;
				if (nameOf(other) !== nameOf(parent.local)) plain = false;
				return;
			}
			if (!isPlainUse(parent, n, key)) plain = false;
		});
	return { plain, flags };
}

/** `let m; ... m = r.exec(s)`: a variable without a type takes the type of a match. */
function matchVariables(program: B.Program): void {
	const matches = new Set(
		find(program, (n): n is B.AssignmentExpression => n.type === 'AssignmentExpression').flatMap(
			({ left, right }) =>
				left.type === 'Identifier' &&
				right.type === 'CallExpression' &&
				isMember(right.callee) &&
				nameOf(right.callee.property) === 'exec'
					? [left.name]
					: [],
		),
	);
	for (const d of find(
		program,
		(n): n is B.VariableDeclarator => n.type === 'VariableDeclarator',
	)) {
		if (d.init || d.id.type !== 'Identifier' || d.id.typeAnnotation) continue;
		if (matches.has(d.id.name))
			d.id.typeAnnotation = typed({
				type: 'TSTypeReference',
				typeName: { type: 'Identifier', name: ' RegExpMatch' },
			} as B.TSTypeReference);
	}
}

/** Turns the loops over `exec` that start at the beginning and run to the end into `matchAll`. */
function matchLoops(program: B.Program, programs: readonly B.Program[]): void {
	const loops = find(program, (n): n is B.WhileStatement => n.type === 'WhileStatement');
	const candidates = loops.flatMap((n) => {
		const made = matchLoop(n);
		return made ? [{ n, ...made }] : [];
	});
	for (const { name } of candidates) {
		const own = candidates.filter((c) => c.name === name);
		const inLoops = new Set<B.Node>(own.map((c) => c.object));
		const { plain, flags } = usesOf(programs, name, (n) => inLoops.has(n));
		if (!plain || !flags?.includes('g') || flags.includes('y')) continue;
		// Left early, the expression would go on from there the next time.
		if (
			own.some((c) => leaves(c.n.body)) &&
			!(own.length === 1 && beside(program, name, own[0]?.n))
		)
			continue;
		rewrite(program, (n) => own.find((c) => c.n === n)?.loop);
	}
}

/** Whether a loop's body can end the loop. */
const leaves = (body: B.Node): boolean =>
	find(
		body,
		(n): n is B.Statement =>
			/^(?:Break|Return|Throw)Statement$/.test(n.type) ||
			(n.type === 'ContinueStatement' && !!n.label),
		(n) => !isFunction(n),
	).length > 0;

/** Whether an expression is declared in the block its loop is in, so each run has a new one. */
const beside = (program: B.Program, name: string, loop: B.Node | undefined): boolean =>
	find(program, (n): n is B.BlockStatement => n.type === 'BlockStatement').some(
		({ body }) =>
			body.includes(loop as B.Statement) &&
			body.some(
				(s) =>
					s.type === 'VariableDeclaration' &&
					s.declarations.some((d) => d.id.type === 'Identifier' && d.id.name === name),
			),
	);

function matchLoop(
	n: B.WhileStatement,
): { loop: B.ForOfStatement; name: string; object: B.Node } | null {
	const { test } = n;
	const nullTest =
		test.type === 'BinaryExpression' &&
		test.operator.startsWith('!=') &&
		test.right.type === 'NullLiteral';
	const e = nullTest ? test.left : test;
	if (e.type !== 'AssignmentExpression' || e.operator !== '=' || e.left.type !== 'Identifier')
		return null;
	const c = e.right;
	if (c.type !== 'CallExpression' || !isMember(c.callee) || c.callee.computed) return null;
	const { object, property } = c.callee;
	const [text] = c.arguments;
	if (object.type !== 'Identifier' || nameOf(property) !== 'exec') return null;
	if (text?.type !== 'Identifier') return null;
	// The loop must be the only one to move the expression on, over a text that stays the same.
	const uses = find(n.body, (i): i is B.Identifier => i.type === 'Identifier').map((i) => i.name);
	if (uses.includes(object.name) || changes(n.body, text.name)) return null;
	const all = {
		...c,
		callee: { ...c.callee, object: text, property: { ...property, name: 'matchAll' } },
		arguments: [object],
	};
	const loop = {
		loc: n.loc,
		leadingComments: n.leadingComments,
		type: 'ForOfStatement',
		left: e.left,
		right: all,
		body: n.body,
		await: false,
	} as unknown as B.ForOfStatement;
	return { loop, name: object.name, object };
}

const changes = (body: B.Node, name: string): boolean =>
	find(
		body,
		(n): n is B.AssignmentExpression =>
			n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.left.name === name,
	).length > 0;
