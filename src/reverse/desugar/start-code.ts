// Code at the top level of a file, which JavaScript runs when it loads the file and VBA has no place
// for:
//
// - `main();` at the end starts the program. In VBA a macro is started by its name, so the call is
//   left out and `main` is Public.
// - The statements of a file that nothing imports and that exports nothing are a script: they are the
//   body of a procedure `main`, with the variables declared between them.
// - Any other statement (`register('pen', Pen);`) goes to a function that the initialiser of the
//   module calls where the statement stood: `const started = startUp();`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { declared, moduleName, type HandFile, type Project } from './files';
import { block, call, copyOf, exported, find, giveBack, id, isFunction, typed } from './rewrite';
import { patternNames } from './steps/bindings';
import { keyword } from './support-call';

const STATEMENT =
	/^(?:Expression|If|For|ForIn|ForOf|While|DoWhile|Switch|Try|Block|Labeled|Throw)Statement$/;

/** A variable whose value is what its module does when it is loaded. */
export type Starting = B.VariableDeclarator & { starts?: boolean };

/** `module.exports = ...` and `Shape.prototype.area = ...`, which are declarations. */
function isDeclaring(s: B.Statement): boolean {
	const e = s.type === 'ExpressionStatement' ? s.expression : null;
	if (e?.type === 'StringLiteral') return true;
	return (
		e?.type === 'AssignmentExpression' &&
		find(
			e.left,
			(n): n is B.Identifier =>
				n.type === 'Identifier' && /^(?:module|exports|prototype)$/.test(n.name),
		).length > 0
	);
}

const isStart = (s: B.Statement): boolean => STATEMENT.test(s.type) && !isDeclaring(s);

/** Whether code waits for a promise itself, not in a function inside it. */
const awaits = (n: B.Node): boolean =>
	find(
		n,
		(x): x is B.Node =>
			x.type === 'AwaitExpression' || (x.type === 'ForOfStatement' && x.await === true),
		(x) => !isFunction(x),
	).length > 0;

/** `if (require.main === module)` and what asks `import.meta`. */
const asksMain = (test: B.Node): boolean =>
	find(
		test,
		(n): n is B.Node =>
			n.type === 'MetaProperty' ||
			(n.type === 'MemberExpression' &&
				n.object.type === 'Identifier' &&
				n.object.name === 'require'),
	).length > 0;

/** The call without arguments that a statement is: `main()`, `void main()`, `main().catch(...)`. */
function startOf(s: B.Statement | undefined): string | null {
	if (s?.type === 'IfStatement' && !s.alternate && asksMain(s.test)) {
		const inner = s.consequent.type === 'BlockStatement' ? s.consequent.body : [s.consequent];
		return inner.length === 1 ? startOf(inner[0]) : null;
	}
	let e: B.Node | null = s?.type === 'ExpressionStatement' ? plain(s.expression) : null;
	while (e) {
		if (e.type === 'AwaitExpression') e = plain(e.argument);
		else if (e.type === 'UnaryExpression' && e.operator === 'void') e = plain(e.argument);
		else if (e.type !== 'CallExpression') return null;
		else if (e.callee.type === 'Identifier') return e.arguments.length ? null : e.callee.name;
		else if (e.callee.type !== 'MemberExpression' || e.callee.property.type !== 'Identifier')
			return null;
		else if (/^(?:catch|finally)$/.test(e.callee.property.name)) e = plain(e.callee.object);
		else return null;
	}
	return null;
}

const isImported = (project: Project, file: HandFile): boolean =>
	project.files.some(({ program }) =>
		program.body.some(
			(s) =>
				(s.type === 'ImportDeclaration' || s.type === 'ExportAllDeclaration') &&
				s.source.value.startsWith('.') &&
				moduleName(s.source.value).toLowerCase() === moduleName(file.fileName).toLowerCase(),
		),
	);

export function startCode(project: Project): void {
	for (const file of project.files) {
		if (!file.program.body.some(isStart)) continue;
		const isEntry = !isImported(project, file);
		if (isEntry) startedByName(project, file);
		if (!file.program.body.some(isStart)) continue;
		if (isEntry && !file.program.body.some((s) => s.type.startsWith('Export')))
			script(project, file);
		else whenLoaded(project, file);
	}
}

/** Leaves out the call at the end that starts the program. */
function startedByName(project: Project, file: HandFile): void {
	const { body } = file.program;
	const last = body.filter(isStart).at(-1) as B.Statement;
	const name = startOf(last);
	const at = body.findIndex((s) => {
		const d = declared(s);
		return d.type === 'FunctionDeclaration' && d.id?.name === name && !d.params.length;
	});
	if (at < 0) return;
	// A program that calls it elsewhere as well runs it more than once.
	const isCalled = body.some(
		(s, i) =>
			i !== at &&
			s !== last &&
			find(s, (n): n is B.Identifier => n.type === 'Identifier' && n.name === name).length > 0,
	);
	if (isCalled) return;
	project.note(file, last, `A VBA macro is started by its name: run ${name}`);
	const s = body[at] as B.Statement;
	if (s.type === 'FunctionDeclaration')
		body[at] = Object.assign(exported(s), { loc: s.loc ?? null });
	body.splice(body.indexOf(last), 1);
}

/** What a script does: its statements, and the variables declared between them. */
function bodyOf({ program: { body } }: HandFile): B.Statement[] | null {
	const from = body.findIndex(isStart);
	const last = body.lastIndexOf(body.filter(isStart).at(-1) as B.Statement);
	const own = body.filter(
		(s, i) => isStart(s) || (i > from && i < last && s.type === 'VariableDeclaration'),
	);
	const names = new Set(
		own.flatMap((s) =>
			s.type === 'VariableDeclaration'
				? s.declarations.flatMap((v) => patternNames(v.id).map((n) => n.name))
				: [],
		),
	);
	// A variable that the functions and classes of the file use too is one of the module.
	const isShared = body.some(
		(s, i) =>
			!own.includes(s) &&
			find(s, (n): n is B.Identifier => n.type === 'Identifier' && names.has(n.name)).length > 0 &&
			(i > from || s.type !== 'VariableDeclaration'),
	);
	return isShared ? null : own;
}

function script(project: Project, file: HandFile): void {
	const { program } = file;
	const all = bodyOf(file) ?? [];
	const from = program.body.findIndex(isStart);
	const isTaken = find(program, (n): n is B.Identifier => n.type === 'Identifier').some(
		(n) => n.name.toLowerCase() === 'main',
	);
	const name = isTaken || project.functionNamed('main') ? project.names.fresh('Start') : 'main';
	project.note(
		file,
		program.body[from] as B.Statement,
		`The statements of the file are the procedure ${name}: VBA runs no code when a module is loaded`,
	);
	const made = functionOf(name, all);
	if (!all.length) whenLoaded(project, file);
	program.body.splice(from, 0, Object.assign(exported(made), { loc: null }));
	program.body = program.body.filter((s) => !all.includes(s));
}

function whenLoaded(project: Project, file: HandFile): void {
	const out: B.Statement[] = [];
	let group: B.Statement[] = [];
	const flush = (): void => {
		const [first] = group;
		if (!first) return;
		project.note(
			file,
			first,
			'VBA runs no code when a module is loaded: the initialiser of the module runs it, before the first of its procedures that is called',
		);
		const make = project.names.fresh('startUp');
		const yes = { type: 'BooleanLiteral', value: true } as B.BooleanLiteral;
		const made = functionOf(make, [...group, giveBack(yes)], keyword('Boolean'));
		const run = call(id(make));
		const init = made.async ? { type: 'AwaitExpression', argument: run } : run;
		out.push({
			type: 'VariableDeclaration',
			kind: 'let',
			declarations: [
				{ type: 'VariableDeclarator', id: id(project.names.fresh('started')), init, starts: true },
			],
		} as unknown as B.VariableDeclaration);
		out.push(made);
		group = [];
	};
	for (const s of file.program.body) {
		if (isStart(s)) group.push(s);
		else {
			// (A function or a type between two statements does not part them.)
			if (s.type === 'VariableDeclaration' || s.type.startsWith('Export')) flush();
			out.push(s);
		}
	}
	flush();
	file.program.body = out;
}

function functionOf(
	name: string,
	body: readonly B.Statement[],
	returns: B.TSType = { type: 'TSVoidKeyword' } as B.TSType,
): B.FunctionDeclaration {
	const own = block([...body]);
	return {
		type: 'FunctionDeclaration',
		id: id(name),
		params: [],
		body: own,
		async: awaits(own),
		generator: false,
		returnType: typed(copyOf(returns)),
	} as unknown as B.FunctionDeclaration;
}
