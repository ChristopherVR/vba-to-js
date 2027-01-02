// Functions that extend a class they are given, and take something else too:
//
//   const withLog = (Base, log) => class extends Base { run(x) { log.push(x); return super.run(x); } };
//   const Logged = withLog(Job, log);
//
// VBA knows a base class only by its name, so the function is written once for each class that a call
// names, `withLogJob(log)`, and made-classes.ts does the rest. With the base alone: mixins.ts.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { declared, type HandFile, type Project } from './files';
import { NameIndex } from './name-index';
import { copyOf, find, id, isFunction, rewrite } from './rewrite';

interface Extending {
	readonly file: HandFile;
	readonly statement: B.Statement;
	readonly name: string;
	readonly fn: B.Function;
	/** Which parameter is the base. */
	readonly at: number;
	/** The copies made so far, by base. */
	readonly copies: Map<string, string>;
}

const isClass = (n: B.Node): n is B.Class => /^Class(?:Declaration|Expression)$/.test(n.type);

/** The function that a statement of a file declares, if it extends one of its parameters. */
function extending(file: HandFile, statement: B.Statement): [B.Node, Extending] | null {
	const d = declared(statement);
	const [v, more] = d.type === 'VariableDeclaration' ? d.declarations : [];
	const fn = d.type === 'FunctionDeclaration' ? d : v?.init && !more ? plain(v.init) : null;
	const named = d.type === 'FunctionDeclaration' ? d.id : v?.id;
	if (!fn || !isFunction(fn) || named?.type !== 'Identifier' || fn.params.length < 2) return null;
	const bases = new Set(
		find(fn.body, isClass).flatMap(({ superClass: s }) => (s?.type === 'Identifier' ? s.name : [])),
	);
	const at = fn.params.findIndex((p) => p.type === 'Identifier' && bases.has(p.name));
	if (at < 0) return null;
	return [v ?? d, { file, statement, name: named.name, fn, at, copies: new Map() }];
}

export function givenBases(project: Project): void {
	const found = new Map<B.Node, Extending>();
	for (const file of project.files)
		for (const s of file.program.body) {
			const e = extending(file, s);
			if (e) found.set(...e);
		}
	if (!found.size) return;
	const index = new NameIndex(project);
	const classes = new Map(project.classes().map((c) => [c.node as B.Node, c]));
	const made: [HandFile, B.Statement, B.Statement][] = [];
	for (const user of project.files)
		rewrite(user.program, (n) => {
			if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier') return;
			const f = found.get(index.binding(n.callee)?.node as B.Node);
			const base = f && n.arguments[f.at];
			const c = base?.type === 'Identifier' && classes.get(index.binding(base)?.node as B.Node);
			if (!f || !c) return;
			let name = f.copies.get(c.name);
			if (!name) {
				name = project.names.fresh(`${f.name}${c.name}`);
				f.copies.set(c.name, name);
				made.push([f.file, f.statement, copyFor(f, c.name, name)]);
				if (c.file !== f.file) project.share(c.file, f.file, [c.name]);
				project.note(
					f.file,
					f.fn,
					`A function that extends a class it is given is written for each`,
				);
			}
			if (user !== f.file) project.share(f.file, user, [name]);
			n.callee = { ...id(name), loc: n.callee.loc ?? null } as B.Identifier;
			n.arguments.splice(f.at, 1);
		});
	for (const [{ program }, after, s] of made)
		program.body.splice(program.body.indexOf(after) + 1, 0, s);
	// One that nothing calls any more is left out.
	for (const { file, statement, name, copies } of found.values()) {
		if (!copies.size || statement !== declared(statement)) continue;
		const { body } = file.program;
		const rest = { type: 'File', body: body.filter((s) => s !== statement) } as unknown as B.Node;
		if (find(rest, (n): n is B.Identifier => n.type === 'Identifier' && n.name === name).length)
			continue;
		body.splice(body.indexOf(statement), 1);
	}
}

function copyFor({ fn, at }: Extending, base: string, name: string): B.Statement {
	const { params, body, async, loc } = copyOf(fn);
	const [p] = params.splice(at, 1);
	const own = (p as B.Identifier).name;
	const rest = { type: 'File', body: [body], params } as unknown as B.Node;
	rewrite(rest, (n, parent, key) => {
		if (n.type !== 'Identifier' || n.name !== own) return undefined;
		const { computed } = (parent ?? {}) as { computed?: boolean };
		if ((key === 'property' || key === 'key') && !computed) return undefined;
		if (parent?.type === 'ObjectProperty') parent.shorthand = false;
		return { ...id(base), loc: n.loc ?? null } as B.Identifier;
	});
	const block =
		body.type === 'BlockStatement'
			? body
			: {
					type: 'BlockStatement',
					directives: [],
					body: [
						{
							type: 'ReturnStatement',
							argument: (rest as unknown as { body: B.Node[] }).body[0],
							loc: body.loc,
						},
					],
				};
	return {
		...{ type: 'FunctionDeclaration', id: id(name), params, body: block },
		...{ async: !!async, generator: false, loc: loc ?? null },
	} as unknown as B.FunctionDeclaration;
}
