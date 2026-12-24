// Classes that are not declared at the top level: a class expression (`const C = class { ... }`), a
// class or an enum inside a function, and an object literal with methods or accessors, which is the
// one object of a class of its own. Each becomes a class of the file, as long as it uses nothing of
// the function around it; the object's class takes what it uses when it is made.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { find, id, isFunction, keyName, member, rewrite, run, self, store } from './rewrite';

/** `chosen` lifts, everywhere, only the objects it accepts. */
export function localClasses(project: Project, chosen?: (o: B.ObjectExpression) => boolean): void {
	for (const file of project.files) {
		const top = file.program.body;
		if (!chosen) file.program.body = top.map((s) => named(s) ?? s);
		const lifted: B.Statement[] = [];
		for (const s of file.program.body) {
			const d = declared(s);
			if (d.type === 'ClassDeclaration' && !chosen) continue;
			lift(project, file, d, lifted, chosen);
		}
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

function lift(
	project: Project,
	file: HandFile,
	root: B.Statement,
	out: B.Statement[],
	chosen?: (o: B.ObjectExpression) => boolean,
): void {
	rewrite(root, (n, parent) => {
		if (!chosen && (n.type === 'ClassDeclaration' || n.type === 'TSEnumDeclaration') && parent) {
			if (n.type === 'ClassDeclaration' && free(n, root).length) return false;
			project.note(
				file,
				n,
				'VBA has no local classes or enums: this one is declared by the module',
			);
			out.push({ ...n } as B.Statement);
			return { type: 'EmptyStatement' } as B.EmptyStatement;
		}
		if (n.type !== 'ObjectExpression' || !(chosen ?? acts)(n)) return;
		return objectClass(project, file, n, root, parent, out) ?? undefined;
	});
}

/** Whether an object literal has code of its own: an accessor, or a method that uses `this`. */
function acts(o: B.ObjectExpression): boolean {
	return o.properties.some(
		(p) =>
			p.type === 'ObjectMethod' &&
			!p.computed &&
			(p.kind !== 'method' ||
				find(p, (n): n is B.ThisExpression => n.type === 'ThisExpression').length > 0),
	);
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

/** The class of an object literal, and the `new` that stands for the literal. */
function objectClass(
	project: Project,
	file: HandFile,
	o: B.ObjectExpression,
	root: B.Statement,
	parent: B.Node | null,
	out: B.Statement[],
): B.Expression | null {
	if (o.properties.some((p) => p.type === 'SpreadElement' || p.computed || keyName(p) === null))
		return null;
	// One given a type is what that type says: a Dictionary, or a class that implements it.
	if (
		parent?.type === 'VariableDeclarator' &&
		'typeAnnotation' in parent.id &&
		parent.id.typeAnnotation
	)
		return null;
	const methods = o.properties.filter((p): p is B.ObjectMethod => p.type === 'ObjectMethod');
	const captured = [...new Set(methods.flatMap((m) => free(m, root)))];
	if (captured.some((name) => changes(root, name))) return null;
	const base =
		parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
			? parent.id.name
			: 'Object';
	const name = project.names.fresh(`${base.charAt(0).toUpperCase()}${base.slice(1)}Class`);
	const fields = new Map(captured.map((c) => [c, project.names.fresh(`${c}Given`)]));
	const params: B.Identifier[] = [];
	const args: B.Expression[] = [];
	const body: B.ClassBody['body'] = [];
	const setup: B.Statement[] = [];
	const field = (key: string, value: B.Expression, isPrivate: boolean): void => {
		const param = project.names.fresh(`${key}Value`);
		body.push({
			type: 'ClassProperty',
			key: id(key),
			value: null,
			accessibility: isPrivate ? 'private' : 'public',
			...annotationOf(value),
		} as unknown as B.ClassProperty);
		params.push({ ...id(param), ...annotationOf(value) } as B.Identifier);
		args.push(value);
		setup.push(run(store(member(self(), key), id(param))));
	};
	for (const p of o.properties)
		if (p.type === 'ObjectProperty') field(keyName(p) as string, p.value as B.Expression, false);
	for (const [local, key] of fields) field(key, id(local), true);
	for (const m of methods) {
		rewrite(m, (n, at, key) => {
			if (n.type !== 'Identifier' || !fields.has(n.name)) return;
			if ((key === 'property' || key === 'key') && !(at as { computed?: boolean }).computed) return;
			if (bindings(m).includes(n.name)) return;
			return member(self(), fields.get(n.name) as string);
		});
		body.push({ ...m, type: 'ClassMethod', static: false } as unknown as B.ClassMethod);
	}
	if (params.length)
		body.push({
			type: 'ClassMethod',
			kind: 'constructor',
			key: id('constructor'),
			params,
			body: { type: 'BlockStatement', body: setup, directives: [] },
		} as unknown as B.ClassMethod);
	project.note(
		file,
		o,
		`An object with methods or accessors is an object of a class of its own, ${name}`,
	);
	out.push({
		type: 'ClassDeclaration',
		id: id(name),
		superClass: null,
		body: { type: 'ClassBody', body },
	} as unknown as B.ClassDeclaration);
	return { type: 'NewExpression', callee: id(name), arguments: args } as unknown as B.NewExpression;
}

/** The type of a literal, for the field that holds it. */
function annotationOf(e: B.Expression): { typeAnnotation?: B.TSTypeAnnotation } {
	const type = {
		NumericLiteral: 'TSNumberKeyword',
		StringLiteral: 'TSStringKeyword',
		TemplateLiteral: 'TSStringKeyword',
		BooleanLiteral: 'TSBooleanKeyword',
	}[e.type as 'NumericLiteral'];
	if (!type) return {};
	return {
		typeAnnotation: {
			type: 'TSTypeAnnotation',
			typeAnnotation: { type },
		} as unknown as B.TSTypeAnnotation,
	};
}

/** Whether anything in `root` gives the local `name` another value. */
function changes(root: B.Node, name: string): boolean {
	return (
		find(root, (n): n is B.Node => {
			if (n.type === 'AssignmentExpression')
				return (
					find(n.left, (i): i is B.Identifier => i.type === 'Identifier' && i.name === name)
						.length > 0 && n.left.type !== 'MemberExpression'
				);
			return (
				n.type === 'UpdateExpression' &&
				n.argument.type === 'Identifier' &&
				n.argument.name === name
			);
		}).length > 0
	);
}
