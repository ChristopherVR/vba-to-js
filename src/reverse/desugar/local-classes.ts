// Classes that are not declared at the top level: a class expression (`const C = class { ... }`), a
// class or an enum inside a function, and an object literal with methods or accessors
// (object-classes.ts). A local class becomes a class of the file, as long as it uses nothing of the
// function around it.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { ObjectClasses } from './object-classes';
import { find, id, isFunction, rewrite } from './rewrite';

/** `chosen` lifts, everywhere, only the objects it accepts. */
export function localClasses(project: Project, chosen?: (o: B.ObjectExpression) => boolean): void {
	for (const file of project.files) {
		const top = file.program.body;
		if (!chosen) file.program.body = top.map((s) => named(s) ?? s);
		const lifted: B.Statement[] = [];
		const objects = new ObjectClasses(project, file, lifted, chosen);
		for (const s of file.program.body) {
			const d = declared(s);
			if (d.type !== 'ClassDeclaration' && !chosen) lift(project, file, d, lifted);
			objects.lift(d);
		}
		for (let i = 0; i < lifted.length; i++) objects.lift(lifted[i] as B.Statement);
		file.program.body.push(...lifted);
	}
}

/** `const C = class { ... }` at the top level, as `class C { ... }`. */
function named(s: B.Statement): B.Statement | null {
	const d = declared(s);
	if (d.type !== 'VariableDeclaration' || d.kind !== 'const' || d.declarations.length !== 1)
		return null;
	const [v] = d.declarations;
	if (v?.init?.type !== 'ClassExpression' || v.id.type !== 'Identifier') return null;
	const cls = { ...v.init, type: 'ClassDeclaration', id: id(v.id.name), loc: d.loc };
	if (d === s) return cls as unknown as B.ClassDeclaration;
	return { ...s, declaration: cls } as B.ExportNamedDeclaration;
}

function lift(project: Project, file: HandFile, root: B.Statement, out: B.Statement[]): void {
	rewrite(root, (n, parent) => {
		if ((n.type === 'ClassDeclaration' || n.type === 'TSEnumDeclaration') && parent) {
			if (n.type === 'ClassDeclaration' && free(n, root).length) return false;
			project.note(
				file,
				n,
				'VBA has no local classes or enums: this one is declared by the module',
			);
			out.push({ ...n } as B.Statement);
			return { type: 'EmptyStatement' } as B.EmptyStatement;
		}
	});
}

/** The names a subtree uses that the function around it, `root`, declares. */
function free(node: B.Node, root: B.Node): string[] {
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
