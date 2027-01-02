// A class declared in a function that uses variables of it: `class Step { run() { return rate * 2; } }`.
// A class of the module has none of them, so its constructor gets them, `new Step(rate)`, and its
// methods read a field. A variable that changes afterwards cannot be given along.
import type * as B from '@babel/types';
import type { Project } from './files';
import {
	block,
	call,
	copyOf,
	find,
	id,
	isFunction,
	member,
	rewrite,
	run,
	self,
	store,
} from './rewrite';

const isMade = (m: B.Node): m is B.ClassMethod =>
	m.type === 'ClassMethod' && m.kind === 'constructor';

/** Whether an identifier is the name of a member. */
const isKey = (parent: B.Node | null, key: string): boolean =>
	(key === 'property' || key === 'key') && !(parent as { computed?: boolean } | null)?.computed;

/** Gives a class what it uses of `root`, in every place that makes one; false when it cannot. */
export function takeAlong(
	project: Project,
	c: B.ClassDeclaration | B.ClassExpression,
	/** The places that make one: `new Step()`, and `super()` of a class below it. */
	sites: readonly (B.NewExpression | B.CallExpression)[],
	root: B.Statement,
	/** The variables it uses, where they are known to keep their values. */
	known?: readonly string[],
): boolean {
	const names = known ?? free(c, root);
	if (!names.length) return true;
	const own = c.id?.name;
	const isUse = (n: B.Node): n is B.Identifier => n.type === 'Identifier' && n.name === own;
	const made = c.body.body.find(isMade);
	const base = c.superClass;
	if (
		(base && base.type !== 'Identifier') ||
		(!known && changes(root, names)) ||
		(!known && made && find(made, (x): x is B.Node => x.type === 'RestElement').length) ||
		// (Another class below it, or the class as a value, would be made without them.)
		(!known && own && find(root, isUse).length > sites.length + 1) ||
		(!known && sites.some((s) => s.arguments.some((a) => a.type === 'SpreadElement'))) ||
		(!made && new Set(sites.map((s) => s.arguments.length)).size > 1)
	)
		return false;
	const count = made ? made.params.length : (sites[0]?.arguments.length ?? 0);
	const constructor = made ?? plainConstructor(project, count, !!base);
	if (!made) c.body.body.push(constructor);
	const fields = new Map(names.map((name) => [name, project.names.fresh(`${name}Given`)]));
	const params = new Map(names.map((name) => [name, project.names.fresh(name)]));
	replace(constructor, params, (name) => id(name));
	replace(c.body, fields, (name) => member(self(), name), constructor);
	const stores = names.map((name) =>
		run(store(member(self(), fields.get(name) as string), id(params.get(name) as string))),
	);
	// The values of the fields may ask for them, so they wait for the constructor.
	for (const f of c.body.body)
		if (f.type === 'ClassProperty' && !f.static && f.value && f.key.type === 'Identifier') {
			stores.push(run(store(member(self(), f.key.name), f.value)));
			f.value = null;
		}
	// (Nothing can follow `...parts`.)
	const isFirst = constructor.params.some((p) => p.type === 'RestElement');
	const more = names.map((name) => id(params.get(name) as string));
	if (isFirst) constructor.params.unshift(...more);
	else constructor.params.push(...more);
	const at = constructor.body.body.findIndex(isSuper);
	constructor.body.body.splice(at + 1, 0, ...stores);
	c.body.body.unshift(
		...names.map(
			(name) =>
				({
					type: 'ClassProperty',
					key: id(fields.get(name) as string),
					value: null,
					static: false,
					computed: false,
					// (Neither console.log nor Object.keys shows it.)
					unlisted: true,
				}) as unknown as B.ClassProperty,
		),
	);
	for (const s of sites) {
		if (isFirst) {
			s.arguments.unshift(...names.map(id));
			continue;
		}
		while (s.arguments.length < count) s.arguments.push(id('undefined'));
		s.arguments.push(...names.map(id));
	}
	return true;
}

const isSuper = (s: B.Statement): boolean =>
	s.type === 'ExpressionStatement' &&
	s.expression.type === 'CallExpression' &&
	s.expression.callee.type === 'Super';

/** A constructor that only hands on what it is given. */
export function restConstructor(project: Project): B.ClassMethod {
	const name = project.names.fresh('values');
	const made = plainConstructor(project, 0, true);
	made.params.push({ type: 'RestElement', argument: id(name) } as B.RestElement);
	for (const c of find(made.body, (n): n is B.CallExpression => n.type === 'CallExpression'))
		c.arguments.push({ type: 'SpreadElement', argument: id(name) } as B.SpreadElement);
	return made;
}

export function plainConstructor(project: Project, count: number, hasBase: boolean): B.ClassMethod {
	const params = Array.from({ length: count }, (_, i) => id(project.names.fresh(`value${i + 1}`)));
	const above = { type: 'Super' } as unknown as B.Expression;
	return {
		type: 'ClassMethod',
		kind: 'constructor',
		key: id('constructor'),
		params,
		body: block(hasBase ? [run(call(above, params.map(copyOf)))] : []),
	} as unknown as B.ClassMethod;
}

function replace(
	root: B.Node,
	names: ReadonlyMap<string, string>,
	by: (name: string) => B.Expression,
	but: B.Node | null = null,
): void {
	rewrite(root, (x, parent, key) => {
		if (x === but) return false;
		const name = x.type === 'Identifier' ? names.get(x.name) : undefined;
		if (name === undefined || isKey(parent, key)) return undefined;
		if (parent?.type === 'ObjectProperty' && parent.shorthand) parent.shorthand = false;
		return by(name);
	});
}

/** Whether one of the variables gets another value somewhere. */
const changes = (root: B.Node, names: readonly string[]): boolean =>
	find(root, (x): x is B.AssignmentExpression | B.UpdateExpression =>
		/^(?:Assignment|Update)Expression$/.test(x.type),
	)
		.map((x) => (x.type === 'UpdateExpression' ? x.argument : x.left))
		.some((t) => t.type === 'Identifier' && names.includes(t.name));

/** The names a subtree uses that the function around it, `root`, declares. */
export function free(node: B.Node, root: B.Node): string[] {
	const inside = new Set(bindings(node));
	const around = new Set(bindings(root));
	const used = new Set<string>();
	rewrite({ type: 'File', node } as unknown as B.Node, (n, parent, key) => {
		if (n.type !== 'Identifier') return;
		const isKey =
			(key === 'property' || key === 'key') && !(parent as { computed?: boolean }).computed;
		if (!isKey) used.add(n.name);
	});
	return [...used].filter((name) => around.has(name) && !inside.has(name));
}

function bindings(root: B.Node): string[] {
	const out: string[] = [];
	const pattern = (p: B.Node | null | undefined): void => {
		if (p?.type === 'Identifier') out.push(p.name);
		else if (p)
			for (const i of find(p, (n): n is B.Identifier => n.type === 'Identifier')) out.push(i.name);
	};
	rewrite({ type: 'File', root } as unknown as B.Node, (n) => {
		if (n.type === 'VariableDeclarator') pattern(n.id);
		else if (isFunction(n)) {
			for (const p of n.params) pattern(p);
			if (n.type === 'FunctionDeclaration' && n !== root && n.id) out.push(n.id.name);
		} else if (n.type === 'CatchClause') pattern(n.param);
	});
	return out;
}
