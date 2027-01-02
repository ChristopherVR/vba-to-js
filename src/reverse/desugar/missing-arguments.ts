// Plain JavaScript lets a call leave out any argument. A parameter without a type that some call of
// its function leaves out is optional then, which VBA has to be told.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { find, isFunction, keyName } from './rewrite';

type Call = B.CallExpression | B.OptionalCallExpression | B.NewExpression;

const isCall = (n: B.Node): n is Call =>
	/^(?:Optional)?CallExpression$|^NewExpression$/.test(n.type);

/** What a call names: `add`, for `box.add()` too, or `new Box`. */
function calleeOf(e: Call): string | null {
	if ((e as { bare?: boolean }).bare) return null;
	const c = plain(e.callee);
	if (c.type === 'Super') return null;
	if (c.type === 'Identifier') return e.type === 'NewExpression' ? `new ${c.name}` : c.name;
	if (c.type !== 'MemberExpression' && c.type !== 'OptionalMemberExpression') return null;
	const name = keyName({ key: c.property, computed: c.computed } as unknown as B.Node);
	return name && e.type === 'NewExpression' ? `new ${name}` : name;
}

/** `this.constructor` */
const isOwn = (n: B.Node): boolean =>
	n.type === 'MemberExpression' &&
	n.object.type === 'ThisExpression' &&
	keyName({ key: n.property, computed: n.computed } as unknown as B.Node) === 'constructor';

export function missingArguments(project: Project): void {
	const programs = project.files.map((f) => f.program);
	const least = new Map<string, number>();
	const note = (name: string, count: number): void => {
		least.set(name, Math.min(least.get(name) ?? count, count));
	};
	for (const p of programs)
		for (const e of find(p, isCall)) {
			const name = calleeOf(e);
			if (name && !e.arguments.some((a) => a.type === 'SpreadElement'))
				note(name, e.arguments.length);
		}
	// `new this.constructor()` makes one of the class, or of any that extends it.
	const all = programs.flatMap((p) =>
		find(p, (n): n is B.ClassDeclaration => n.type === 'ClassDeclaration'),
	);
	const isOf = (
		c: B.ClassDeclaration | undefined,
		base: B.ClassDeclaration,
		depth = 0,
	): boolean => {
		if (!c || c === base) return !!c;
		const above = c.superClass?.type === 'Identifier' ? c.superClass.name : null;
		return (
			depth < 50 &&
			!!above &&
			isOf(
				all.find((x) => x.id?.name === above),
				base,
				depth + 1,
			)
		);
	};
	for (const c of all)
		for (const e of find(c.body, isCall)) {
			if (e.type !== 'NewExpression' || !isOwn(plain(e.callee))) continue;
			if (e.arguments.some((a) => a.type === 'SpreadElement')) continue;
			for (const d of all) if (isOf(d, c)) note(`new ${d.id?.name}`, e.arguments.length);
		}
	const bases = new Map<string, string>();
	// `new Urgent()` runs the constructor of the base where the class has none of its own.
	for (const p of programs)
		for (const c of find(p, (n): n is B.ClassDeclaration => n.type === 'ClassDeclaration')) {
			const isMade = c.body.body.some((m) => keyName(m) === 'constructor');
			if (!isMade && c.id && c.superClass?.type === 'Identifier')
				bases.set(c.id.name, c.superClass.name);
		}
	for (const name of bases.keys()) {
		const count = least.get(`new ${name}`);
		if (count === undefined) continue;
		let at = name;
		for (let i = 0; i < 100 && bases.has(at); i++) at = bases.get(at) as string;
		note(`new ${at}`, count);
	}
	const open = (f: B.Function, name: string): void => {
		const from = least.get(name);
		if (from === undefined) return;
		f.params.forEach((p, i) => {
			if (i >= from && p.type === 'Identifier' && !p.typeAnnotation) p.optional = true;
		});
	};
	// Each function with the name it is called by.
	const named = new Map<string, B.Function[]>();
	const add = (name: string | null | undefined, f: B.Node | null | undefined): void => {
		const at = f && plain(f);
		if (name && at && isFunction(at)) named.set(name, [...(named.get(name) ?? []), at]);
	};
	for (const p of programs)
		for (const n of find(p, (_): _ is B.Node => true)) {
			if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression') {
				for (const m of n.body.body)
					if (m.type === 'ClassProperty') add(keyName(m), m.value);
					else if (m.type === 'ClassMethod')
						add(m.kind === 'constructor' ? `new ${n.id?.name}` : keyName(m), m);
			} else if (n.type === 'FunctionDeclaration') add(n.id?.name, n);
			else if (n.type === 'ObjectMethod') add(keyName(n), n);
			else if (n.type === 'ObjectProperty') add(keyName(n), n.value);
			else if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier')
				add(n.id.name, n.init);
			else if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression')
				add(keyName({ key: n.left.property, computed: n.left.computed } as never), n.right);
		}
	for (const [name, list] of named) for (const f of list) open(f, name);
	// A callback, by the name of the parameter that takes it.
	for (const p of programs)
		for (const e of find(p, isCall))
			e.arguments.forEach((a, i) => {
				const f = plain(a);
				if (!isFunction(f)) return;
				for (const { params } of named.get(calleeOf(e) ?? '') ?? []) {
					const taker = params[i];
					if (taker?.type === 'Identifier') open(f, taker.name);
				}
			});
}
