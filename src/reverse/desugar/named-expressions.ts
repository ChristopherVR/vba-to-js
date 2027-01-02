// Classes that a function gives as a value, before made-classes.ts moves them out of it.
import type * as B from '@babel/types';
import type { ClassOrigin } from './class-origin';
import type { Project } from './files';
import { block, find, giveBack, id, isFunction, rewrite } from './rewrite';
import { patternNames } from './steps/bindings';

/** Whether a class extends none, a class of these names or an error. */
export const isClassName = (e: B.Node | null | undefined, classes: ReadonlySet<string>): boolean =>
	!e ||
	(e.type === 'Identifier' && (classes.has(e.name) || /^[A-Z]\w*Error$|^Error$/.test(e.name)));

const isClass = (n: B.Node): n is B.Class => /^Class(?:Declaration|Expression)$/.test(n.type);

/** The classes that extend a parameter, whatever class has the name of it: mixins.ts has those. */
export function ofParameters(program: B.Program): Set<B.Node> {
	const out = new Set<B.Node>();
	for (const c of find(program, isFunction)) {
		const names = new Set(c.params.flatMap((p) => patternNames(p).map((x) => x.name)));
		for (const n of names.size ? find(c.body, isClass) : [])
			if (n.superClass?.type === 'Identifier' && names.has(n.superClass.name)) out.add(n);
	}
	return out;
}

/** `return class { ... }` in a function as `class Made { ... } return Made;`. */
export function namedExpressions(project: Project): void {
	const top = new Set(project.classes().map((c) => c.name));
	for (const { program } of project.files) {
		const classes = new Set([
			...top,
			...find(program, (n): n is B.ClassDeclaration => n.type === 'ClassDeclaration').flatMap((c) =>
				c.id ? [c.id.name] : [],
			),
		]);
		const given = ofParameters(program);
		const isOpen = (n: B.Node): n is B.ClassExpression =>
			n.type === 'ClassExpression' && !given.has(n) && isClassName(n.superClass, classes);
		const inside = (n: B.Node): B.ClassExpression[] =>
			find(n, isOpen, (x) => !isFunction(x) && x.type !== 'ClassBody');
		const named = (list: B.Statement[]): void => {
			for (let i = 0; i < list.length; i++) {
				const s = list[i] as B.Statement;
				if (!/^(?:Return|Expression|Variable)/.test(s.type)) continue;
				const made: B.Statement[] = [];
				rewrite({ type: 'File', s } as unknown as B.Node, (x, parent, key) => {
					if (isFunction(x) || x.type === 'ClassBody') return false;
					if (!isOpen(x) || (parent?.type === 'NewExpression' && key === 'callee'))
						return undefined;
					const name = project.names.fresh(x.id?.name ?? 'LocalClass');
					(x.body as ClassOrigin).named ??= x.id?.name ?? '';
					const own = { ...x, type: 'ClassDeclaration', id: id(name) };
					made.push(own as unknown as B.Statement);
					return { ...id(name), loc: x.loc ?? null } as B.Identifier;
				});
				list.splice(i, 0, ...made);
				i += made.length;
			}
		};
		// `for (const tag of tags) made[tag] = class { ... };`
		rewrite(program, (n) => {
			const at = n as unknown as Record<string, B.Statement | null | undefined>;
			if (!/^(?:For|While|DoWhile|If)/.test(n.type)) return;
			for (const key of ['body', 'consequent', 'alternate']) {
				const s = at[key];
				if (s && /^Expression/.test(s.type) && inside(s).length) at[key] = block([s]);
			}
		});
		for (const s of program.body) for (const list of lists(s)) named(list);
		rewrite(program, (n) => {
			if (!isFunction(n)) return;
			if (n.body.type !== 'BlockStatement' && inside(n.body).length)
				n.body = block([giveBack(n.body)]);
			if (n.body.type === 'BlockStatement') for (const list of lists(n.body)) named(list);
		});
	}
}

/** The lists of statements in one, those of the functions in it not included. */
function* lists(s: B.Statement): Generator<B.Statement[]> {
	const isOuter = (n: B.Node): boolean => n === s || (!isFunction(n) && n.type !== 'ClassBody');
	const isBlock = (n: B.Node): n is B.BlockStatement => n.type === 'BlockStatement';
	if (isFunction(s)) return;
	for (const b of find(s, isBlock, isOuter)) yield b.body;
}
