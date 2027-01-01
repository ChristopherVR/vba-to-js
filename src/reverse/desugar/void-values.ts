// `void f()` does what stands behind it and gives undefined. `(x) => void xs.push(x)` is a function
// of one statement, `return void f()` the statement and then a return; anywhere else the operand
// comes first and undefined after it.
import type * as B from '@babel/types';
import { annotationOf, interfaceNamed } from './annotations';
import type { Project } from './files';
import { nameOf, NameIndex } from './name-index';
import { returnsValue } from '../function-shape';
import { block, find, id, isFunction, keyName, rewrite, run, typed } from './rewrite';
import { keyword } from './support-call';

/** Whether an operand does nothing: `void 0`. */
const isIdle = (e: B.Node): boolean => /Literal$|^Identifier$/.test(e.type);

const voided = (n: B.Node | null | undefined): B.Expression | null =>
	n?.type === 'UnaryExpression' && n.operator === 'void' && !isIdle(n.argument) ? n.argument : null;

/** `{ f(); return; }` for a return that gives nothing. */
function alone(e: B.Expression, n: B.ReturnStatement): B.BlockStatement {
	const done = { type: 'ReturnStatement', argument: null, loc: n.loc } as B.ReturnStatement;
	return { ...block([{ ...run(e), loc: n.loc ?? null }, done]), loc: n.loc ?? null };
}

export function voidValues(project: Project): void {
	for (const { program } of project.files)
		rewrite(program, (n, parent) => {
			if (n.type === 'ArrowFunctionExpression') {
				const e = voided(n.body);
				if (e) {
					n.body = { ...block([run(e)]), loc: n.body.loc ?? null };
					n.expression = false;
				}
				return undefined;
			}
			if (n.type === 'ReturnStatement') {
				const e = voided(n.argument);
				if (!e) return undefined;
				return alone(e, n);
			}
			const e = voided(n);
			if (!e || (parent as B.Node).type === 'ExpressionStatement') return undefined;
			return {
				type: 'SequenceExpression',
				expressions: [e, id('undefined')],
				loc: n.loc,
			} as B.SequenceExpression;
		});
}

/** Where a value is taken: `x = f()`, `g(f())`, `${f()}`. A call alone, or behind `&&`, is none. */
const TAKES =
	/^(?:VariableDeclarator|AssignmentExpression|TemplateLiteral|BinaryExpression|ArrayExpression|ObjectProperty|(?:Optional)?CallExpression|NewExpression|AwaitExpression)$/;

/** Names that lists, maps and texts have too: `rows.push(3)` need not be the class's own `push`. */
const SHARED = new Set(
	[Array, Map, Set, String, Date, RegExp, Promise, Object].flatMap((c) =>
		Object.getOwnPropertyNames(c.prototype),
	),
);

const isShared = (e: B.Node): boolean =>
	e.type === 'MemberExpression' && SHARED.has((e.property as B.Identifier).name);

const saysVoid = (m: B.TSMethodSignature): boolean =>
	m.typeAnnotation?.typeAnnotation.type === 'TSVoidKeyword';

const isVoid = (t: B.Node): boolean =>
	t.type === 'TSTypeAnnotation' && t.typeAnnotation.type === 'TSVoidKeyword';

/** What `type Cleanup = ...` stands for. */
function aliased(name: string, project: Project): B.TSType | null {
	for (const { program } of project.files)
		for (const d of find(
			program,
			(n): n is B.TSTypeAliasDeclaration => n.type === 'TSTypeAliasDeclaration',
		))
			if (d.id.name === name && d.typeAnnotation.type === 'TSUnionType') return d.typeAnnotation;
	return null;
}

/** `void | (() => void)`: what is given may be nothing, so a method without a result will do. */
const mayBeVoid = (t: B.TSType | null | undefined, project: Project): boolean => {
	if (t?.type === 'TSTypeReference' && t.typeName.type === 'Identifier')
		return mayBeVoid(aliased(t.typeName.name, project), project);
	return (
		t?.type === 'TSUnionType' &&
		t.types.some((x) => x.type === 'TSVoidKeyword' || x.type === 'TSUndefinedKeyword')
	);
};

/** The names of an interface's methods that may give nothing, and of all it asks for. */
function asked(
	i: B.TSInterfaceDeclaration,
	project: Project,
): { all: string[]; loose: Set<string> } {
	const loose = new Set<string>();
	const all: string[] = [];
	for (const m of i.body.body) {
		const name = keyName(m);
		if (name === null) continue;
		if (!(m as { optional?: boolean }).optional) all.push(name);
		const own = m.type === 'TSPropertySignature' ? m.typeAnnotation?.typeAnnotation : m;
		const t =
			own?.type === 'TSMethodSignature' || own?.type === 'TSFunctionType'
				? own.typeAnnotation
				: null;
		if (mayBeVoid(t?.typeAnnotation, project)) loose.add(name);
	}
	return { all, loose };
}

/**
 * `setup() { … }` of a class that stands for an interface whose `setup` may give something, or in
 * JavaScript beside a class whose `setup` does: its result is asked for, so it is a Function too.
 */
function resultsAskedFor(project: Project): void {
	const methods = (c: B.Class): B.ClassMethod[] =>
		c.body.body.filter((m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'method');
	const interfaces = project.files.flatMap(({ program }) =>
		find(program, (n): n is B.TSInterfaceDeclaration => n.type === 'TSInterfaceDeclaration').map(
			(i) => asked(i, project),
		),
	);
	const plain = project.files
		.filter((f) => f.untyped)
		.flatMap(({ program }) =>
			find(program, (n): n is B.Class => /^Class(?:Decl|Expr)/.test(n.type)),
		);
	const given = new Set(
		plain.flatMap((c) =>
			methods(c)
				.filter(returnsValue)
				.map((m) => keyName(m) ?? ''),
		),
	);
	const open = (c: B.Class, names: ReadonlySet<string>): void => {
		for (const m of methods(c))
			if (
				(!m.returnType || isVoid(m.returnType)) &&
				!m.async &&
				!m.generator &&
				!returnsValue(m) &&
				names.has(keyName(m) ?? '')
			)
				m.returnType = typed(keyword('Any'));
	};
	for (const c of plain) open(c, given);
	for (const { node } of project.classes()) {
		const own = new Set(node.body.body.map((m) => keyName(m as B.ClassMethod)));
		for (const i of interfaces)
			if (i.loose.size && i.all.every((name) => own.has(name))) open(node, i.loose);
	}
}

/**
 * `area() { throw new Error('abstract'); }` where a class below gives an area: one is called in the
 * place of the other, so VBA needs a Function for both.
 */
function sameResults(project: Project): void {
	const classes = new Map(project.classes().map((c) => [c.name, c.node]));
	const methods = (c: B.Class): B.ClassMethod[] =>
		c.body.body.filter((m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'method');
	for (const c of classes.values()) {
		const seen = new Set<B.Class>([c]);
		const base = ({ superClass: s }: B.Class): B.Class | undefined =>
			s?.type === 'Identifier' ? classes.get(s.name) : undefined;
		for (let at = base(c); at && !seen.has(at); at = base(at)) {
			seen.add(at);
			for (const a of methods(c))
				for (const b of methods(at)) {
					if (keyName(a) !== keyName(b) || a.static !== b.static) continue;
					const [x, y] = [a, b].map((m) => !!m.returnType || returnsValue(m));
					if (x === y) continue;
					(x ? b : a).returnType = typed(keyword('Any'));
				}
		}
	}
}

/** `log(f())` of a function without a result, which is a Sub: it runs, and the value is undefined. */
export function emptyResults(project: Project): void {
	resultsAskedFor(project);
	sameResults(project);
	const names = new NameIndex(project);
	const classes = new Map(project.classes().map((c) => [c.name, c.node]));
	/** Names of members that give something in one place or another. */
	const gives = new Set<string>();
	for (const { program } of project.files)
		for (const n of find(program, (x): x is B.Node => /Property$|Signature$/.test(x.type))) {
			const isVoid = n.type === 'TSMethodSignature' && saysVoid(n);
			if (!isVoid) gives.add(keyName(n) ?? '');
		}
	const isSub = (f: B.Node | null | undefined, depth = 0): boolean => {
		if (f?.type === 'TSMethodSignature') return saysVoid(f);
		return (
			!!f &&
			isFunction(f) &&
			!f.async &&
			!f.generator &&
			f.body?.type === 'BlockStatement' &&
			names.results(f).every((r) => depth < 9 && isEmpty(r, depth + 1)) &&
			(f as { kind?: string }).kind !== 'get'
		);
	};
	/** The type of `x` in `for (const x of xs)`. */
	const itemOf = (list: B.Node | null): B.TSType | null => {
		const d = list?.type === 'Identifier' ? names.binding(list)?.node : null;
		const t = d && annotationOf(d.type === 'VariableDeclarator' ? d.id : d);
		const all = t?.type === 'TSTypeOperator' ? t.typeAnnotation : t;
		return all?.type === 'TSArrayType' ? all.elementType : null;
	};
	/** The class or interface of `t` in `t.add(1)`, as its declaration says it. */
	const typeName = (e: B.Node): string | null => {
		const d = e.type === 'Identifier' ? names.binding(e)?.node : null;
		if (!d) return null;
		const own = annotationOf(d.type === 'VariableDeclarator' ? d.id : d);
		const t = own ?? itemOf(names.listOf(d));
		if (t?.type === 'TSTypeReference' && t.typeName.type === 'Identifier') return t.typeName.name;
		const init = !t && d.type === 'VariableDeclarator' ? d.init : null;
		return init?.type === 'NewExpression' && init.callee.type === 'Identifier'
			? init.callee.name
			: null;
	};
	const memberOf = (name: string | null, key: string, depth = 0): B.Node | null => {
		const c = name === null || depth > 9 ? null : classes.get(name);
		const all = c ? c.body.body : name === null ? [] : interfaceNamed(project, name)?.body.body;
		const own = all?.find((m) => keyName(m) === key);
		if (own || c?.superClass?.type !== 'Identifier') return own ?? null;
		return memberOf(c.superClass.name, key, depth + 1);
	};
	const target = (e: B.CallExpression): B.Node | null | undefined => {
		const { callee: c } = e;
		const name = c.type === 'MemberExpression' ? typeName(c.object) : null;
		const key = c.type === 'MemberExpression' && !c.computed ? nameOf(c.property) : null;
		const own = key === null ? null : memberOf(name, key);
		if (own || c.type !== 'MemberExpression') return own ?? names.target(e);
		return isShared(c) || key === null || gives.has(key) ? null : names.target(e);
	};
	/** `return log(x);` gives back what is none. */
	const isEmpty = (e: B.Node, depth: number): e is B.CallExpression =>
		e.type === 'CallExpression' && isSub(target(e), depth);
	for (const { program } of project.files)
		rewrite(program, (n, parent, key) => {
			// `() => this.tick()` is a Sub too.
			if (n.type === 'ArrowFunctionExpression' && isEmpty(n.body, 0)) {
				n.body = { ...block([run(n.body)]), loc: n.body.loc ?? null };
				n.expression = false;
				return undefined;
			}
			if (n.type === 'ReturnStatement' && n.argument && isEmpty(n.argument, 0))
				return alone(n.argument, n);
			if (n.type !== 'CallExpression' || !TAKES.test((parent as B.Node).type)) return undefined;
			if (key === 'callee' || !isSub(target(n))) return undefined;
			return {
				type: 'SequenceExpression',
				expressions: [{ ...n }, id('undefined')],
				loc: n.loc,
			} as B.SequenceExpression;
		});
}
