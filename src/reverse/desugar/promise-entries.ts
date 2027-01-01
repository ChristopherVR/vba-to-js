// Where a run starts: the exported functions that nothing in the program calls. One whose code can
// leave something in the queue of promises and timers runs what is left in it before it ends.
import type * as B from '@babel/types';
import { returned } from './async-names';
import { declared, type HandFile, type Project } from './files';
import { block, copyOf, find, giveBack, id, isFunction, rewrite, run, variable } from './rewrite';
import { TIMERS } from './promise-calls';
import { Bindings } from './steps/bindings';
import { support } from './support-call';

/** `export const main = async () => { ... }` as the function that it is. */
function asFunction(
	s: B.Statement,
	used: ReadonlySet<string>,
	listed: ReadonlySet<string>,
): B.Statement {
	const d = declared(s);
	const [v, other] = d.type === 'VariableDeclaration' && d.kind === 'const' ? d.declarations : [];
	const f = v?.init;
	if (!v || other || !f || !isFunction(f) || v.id.type !== 'Identifier') return s;
	if (s === d && !listed.has(v.id.name)) return s;
	if (used.has(v.id.name) || (v.id.typeAnnotation && f.params.length)) return s;
	const { params, body, async, generator, returnType, typeParameters } = f as B.FunctionExpression;
	const made = {
		...{ type: 'FunctionDeclaration', id: id(v.id.name), params, async, generator, returnType },
		...{ typeParameters, loc: (d as B.Node).loc },
		body:
			(body as B.Node).type === 'BlockStatement'
				? body
				: block([giveBack(body as B.Node as B.Expression)]),
	} as unknown as B.FunctionDeclaration;
	if (s === d) return made;
	(s as B.ExportNamedDeclaration).declaration = made;
	return s;
}

/** The names in `export { run };`. */
const listedIn = (program: B.Program): Set<string> =>
	new Set(
		program.body.flatMap((s) =>
			s.type === 'ExportNamedDeclaration' && !s.source
				? s.specifiers.flatMap((x) => (x.type === 'ExportSpecifier' ? [x.local.name] : []))
				: [],
		),
	);

/** The names of the top level that the program mentions. */
function mentioned(project: Project): Set<string> {
	const used = new Set<string>();
	for (const { program } of project.files) {
		const names = new Bindings(program);
		rewrite(program, (n, parent, key) => {
			if (n.type !== 'Identifier' || key === 'id') return;
			const b = names.of(n);
			// (A parameter, a local variable or a member of the same name is another thing.)
			if (b && b.fn) return;
			if (parent?.type === 'ExportSpecifier') return;
			const isKey = key === 'key' && (parent as { computed?: boolean } | null)?.computed !== true;
			const isMember =
				key === 'property' &&
				parent?.type === 'MemberExpression' &&
				!parent.computed &&
				names.of(parent.object)?.kind !== 'import';
			if (!isKey && !isMember) used.add(n.name);
		});
	}
	return used;
}

/** Writes each `export const main = async () => { ... }` that starts a run as a function. */
export function entryFunctions(project: Project): void {
	const used = mentioned(project);
	for (const { program } of project.files) {
		const listed = listedIn(program);
		program.body = program.body.map((s) => asFunction(s, used, listed));
	}
}

/** The exported functions that nothing in the program mentions: where VBA starts a run. */
export function entries(project: Project): { file: HandFile; node: B.FunctionDeclaration }[] {
	const used = mentioned(project);
	return project.files.flatMap((file) =>
		file.program.body.flatMap((s) => {
			const node = declared(s);
			if (node.type !== 'FunctionDeclaration' || !node.id) return [];
			if (s === node && !listedIn(file.program).has(node.id.name)) return [];
			if (node.generator || used.has(node.id.name)) return [];
			return [{ file, node }];
		}),
	);
}

/** The top-level names whose code can leave something in the queue. */
export function touching(project: Project): Set<string> {
	const uses = new Map<string, Set<string>>();
	const out = new Set<string>();
	for (const { program } of project.files)
		for (const s of program.body) {
			const d = declared(s) as B.FunctionDeclaration;
			const names = d.id
				? [d.id.name]
				: find(d, (n): n is B.VariableDeclarator => n.type === 'VariableDeclarator').flatMap((v) =>
						v.id.type === 'Identifier' ? [v.id.name] : [],
					);
			const mentioned = new Set(
				find(d, (n): n is B.Identifier => n.type === 'Identifier').map((i) => i.name),
			);
			const direct =
				find(d, (n): n is B.Function => isFunction(n) && n.async === true).length > 0 ||
				mentioned.has('Promise') ||
				[...TIMERS].some((t) => mentioned.has(t));
			for (const name of names) {
				uses.set(name, mentioned);
				if (direct) out.add(name);
			}
		}
	for (let more = true; more;) {
		more = false;
		for (const [name, mentioned] of uses)
			if (!out.has(name) && [...mentioned].some((m) => out.has(m))) {
				out.add(name);
				more = true;
			}
	}
	return out;
}

/** Where VBA starts a run: an empty queue first, and what is left in it last. */
export function entry(project: Project, file: HandFile, f: B.FunctionDeclaration): void {
	project.note(
		file,
		f.id ?? f,
		'Promises and timers wait in a queue of the support module: this procedure, which VBA calls, runs what is left in it before it ends',
	);
	const start = run(support('JobsStart'));
	const finish = run(support('JobsRun'));
	const { body } = f.body;
	const exits = find(
		f.body,
		(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
		(n) => !isFunction(n),
	);
	const last = body.at(-1);
	if (!exits.length) {
		body.unshift(start);
		body.push(finish);
		return;
	}
	const value = project.names.fresh('result');
	if (
		exits.length === 1 &&
		last?.type === 'ReturnStatement' &&
		last === exits[0] &&
		last.argument
	) {
		body.splice(
			-1,
			1,
			variable('const', value, last.argument, returned(f)),
			finish,
			giveBack(id(value)),
		);
		body.unshift(start);
		return;
	}
	// Several ways out: the procedure's own statements are a function of their own.
	const name = project.names.fresh(`${f.id?.name ?? 'run'}Body`);
	const inner = { ...f, id: id(name), leadingComments: null } as B.FunctionDeclaration;
	const args = f.params.map((p) => copyOf(p.type === 'AssignmentPattern' ? p.left : p));
	const own = args.map((a) =>
		a.type === 'RestElement' ? { ...a, type: 'SpreadElement' } : id((a as B.Identifier).name),
	);
	const call = {
		type: 'CallExpression',
		callee: id(name),
		arguments: own,
	} as unknown as B.CallExpression;
	f.body = block(
		exits.some((r) => r.argument)
			? [start, variable('const', value, call, returned(f)), finish, giveBack(id(value))]
			: [start, run(call), finish],
	);
	const list = file.program.body;
	list.splice(list.findIndex((s) => declared(s) === f) + 1, 0, inner);
}
