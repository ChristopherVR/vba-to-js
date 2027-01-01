// Classes that are not declared at the top level: a class expression (`const C = class { ... }`), a
// class or an enum inside a function, and an object literal with methods or accessors
// (object-classes.ts). A local class becomes a class of the file, as long as it uses nothing of the
// function around it.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { ObjectClasses } from './object-classes';
import { find, id, keyName, rewrite } from './rewrite';
import { takeAlong } from './captured-class';

/** `chosen` lifts, everywhere, only the objects it accepts. */
export function localClasses(project: Project, chosen?: (o: B.ObjectExpression) => boolean): void {
	for (const file of project.files) {
		const top = file.program.body;
		if (!chosen) file.program.body = top.map((s) => named(s) ?? s);
		const lifted: B.Statement[] = [];
		const objects = new ObjectClasses(project, file, lifted, chosen);
		for (const s of file.program.body) {
			const d = declared(s);
			if (!chosen) lift(project, file, d, lifted);
			objects.lift(d);
		}
		for (let i = 0; i < lifted.length; i++) objects.lift(lifted[i] as B.Statement);
		file.program.body.push(...lifted);
	}
}

/** An enum of a function as one of the module, where no other thing of the module has its name. */
export function localEnums(project: Project): void {
	for (const { program } of project.files) {
		const top = new Set<B.Node>(program.body.map(declared));
		const names = new Set(
			[...top].map((d) => ((d as { id?: B.Node | null }).id as B.Identifier | undefined)?.name),
		);
		const out: B.Statement[] = [];
		rewrite(program, (n) => {
			if (n.type !== 'TSEnumDeclaration' || top.has(n) || names.has(n.id.name)) return undefined;
			names.add(n.id.name);
			out.push({ ...n } as B.Statement);
			return NOTHING();
		});
		program.body.unshift(...out);
	}
}

/** `const C = class { ... }` inside a function, as `class C { ... }`. */
export function namedClasses(project: Project): void {
	for (const { program } of project.files) {
		const top = new Set<B.Node>(program.body.map(declared));
		rewrite(program, (n) =>
			n.type === 'VariableDeclaration' && !top.has(n) ? (named(n) ?? undefined) : undefined,
		);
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
		// `new (class extends Step { ... })(a)`: a class with one object.
		if (n.type === 'NewExpression' && n.callee.type === 'ClassExpression') {
			const { callee } = n;
			const base = callee.superClass?.type === 'Identifier' ? callee.superClass.name : 'Object';
			const name = project.names.fresh(callee.id?.name ?? `${base}Class`);
			if (!takeAlong(project, callee, [n], root)) return undefined;
			out.push({ ...callee, type: 'ClassDeclaration', id: id(name) } as unknown as B.Statement);
			n.callee = id(name);
			openFor(root, callee);
			return undefined;
		}
		if ((n.type === 'ClassDeclaration' || n.type === 'TSEnumDeclaration') && parent) {
			if (n.type === 'ClassDeclaration') return liftClass(n) ? NOTHING() : false;
			project.note(
				file,
				n,
				'VBA has no local classes or enums: this one is declared by the module',
			);
			out.push({ ...n } as B.Statement);
			return NOTHING();
		}
		return undefined;
	});

	/** A class of a function as one of the module, when what it uses can come along. */
	function liftClass(c: B.ClassDeclaration): boolean {
		const name = c.id?.name;
		const made = find(root, (x): x is B.NewExpression => x.type === 'NewExpression').filter(
			(x) => x.callee.type === 'Identifier' && x.callee.name === name,
		);
		if (!takeAlong(project, c, made, root)) return false;
		project.note(file, c, 'VBA has no local classes or enums: this one is declared by the module');
		out.push({ ...c } as B.Statement);
		openFor(root, c);
		return true;
	}
}

/** Lets a class that was written inside another one go on using the private members of that one. */
function openFor(root: B.Node, c: B.Node): void {
	if (root.type !== 'ClassDeclaration') return;
	const used = new Set(
		find(c, (n): n is B.MemberExpression => n.type === 'MemberExpression').map((n) =>
			keyName({ key: n.property, computed: n.computed } as unknown as B.Node),
		),
	);
	for (const m of root.body.body)
		if (used.has(keyName(m)) && (m as B.ClassProperty).accessibility)
			(m as B.ClassProperty).accessibility = 'public';
}

const NOTHING = (): B.EmptyStatement => ({ type: 'EmptyStatement' }) as B.EmptyStatement;
