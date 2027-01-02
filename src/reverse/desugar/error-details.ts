// `const e = new Error('no funds'); e.code = 'E_FUNDS';`, and the same with `Object.assign`: an Error
// object of VBA has no more members than it was made with, so such an error is one of a class that has them.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { find, id, keyName } from './rewrite';
import { Bindings } from './steps/bindings';
import { statement } from './steps/code';

const OWN = /^(?:message|name|stack|cause)$/;

const isErrorMade = (n: B.Node | null | undefined): n is B.NewExpression =>
	n?.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Error';

const nameIn = (e: B.MemberExpression): string | null =>
	keyName({ key: e.property, computed: e.computed } as unknown as B.Node);

/** The fields that a method gives the object: `this.status = status`. */
const storedIn = (m: B.ClassMethod): string[] =>
	find(m.body, (n): n is B.AssignmentExpression => n.type === 'AssignmentExpression').flatMap(
		({ left }) =>
			left.type === 'MemberExpression' && left.object.type === 'ThisExpression'
				? [nameIn(left) ?? '']
				: [],
	);

/** The fields of the classes that extend an error, `isAll`: with those that only their code names. */
function ownFields(project: Project, isAll: boolean): string[] {
	const classes = project.classes();
	const isOne = (name: string, depth = 0): boolean => {
		if (/^(?:\w*Error)$/.test(name) && !classes.some((c) => c.name === name)) return true;
		const above = classes.find((c) => c.name === name)?.node.superClass;
		return above?.type === 'Identifier' && depth < 9 && isOne(above.name, depth + 1);
	};
	return classes
		.filter((c) => isOne(c.name))
		.flatMap((c) =>
			c.node.body.body.flatMap((m) => {
				if (m.type === 'ClassProperty') return m.static ? [] : [keyName(m) ?? ''];
				if (!isAll || m.type !== 'ClassMethod' || m.static) return [];
				return m.kind === 'get' ? [keyName(m) ?? ''] : storedIn(m);
			}),
		)
		.filter((n) => n && !OWN.test(n));
}

/** A parameter that gets an error: `catch (e)`, and `(err) => ...` by what it is called. */
const ERROR = /^(?:e|ex|err|error|reason|failure)$/i;

/** The names that a file gives errors after they are caught, and those of `new TypeError(...)`. */
function caughtFields(program: B.Program): string[] {
	const names = new Bindings(program);
	const isError = (n: B.Node | undefined): boolean => {
		const at = n && plain(n);
		if (at?.type === 'NewExpression') return ofLibrary(at);
		const b = at?.type === 'Identifier' ? names.of(at) : undefined;
		if (!b || at?.type !== 'Identifier') return false;
		const { node } = b;
		if (node.type === 'VariableDeclarator') return !!node.init && ofLibrary(plain(node.init));
		const isCaught = find(program, (c): c is B.CatchClause => c.type === 'CatchClause').some(
			(c) => c.param === node || (c.param?.type === 'Identifier' && c.param.name === b.name),
		);
		return isCaught || (b.kind === 'parameter' && ERROR.test(b.name));
	};
	const out: string[] = [];
	for (const n of find(program, (x): x is B.Node => /^(?:Assign|Call)/.test(x.type))) {
		if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression') {
			const name = nameIn(n.left);
			if (name && isError(n.left.object)) out.push(name);
		}
		if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') continue;
		const [target, ...given] = n.arguments;
		const { object } = n.callee;
		if (nameIn(n.callee) !== 'assign' || object.type !== 'Identifier' || object.name !== 'Object')
			continue;
		if (isError(target))
			for (const g of given)
				if (g.type === 'ObjectExpression') out.push(...g.properties.map((p) => keyName(p) ?? ''));
	}
	return out.filter((name) => /^[a-z_$][\w$]*$/i.test(name) && !OWN.test(name));
}

const ofLibrary = (n: B.Node): boolean =>
	n.type === 'NewExpression' &&
	n.callee.type === 'Identifier' &&
	/^(?:Type|Range|Syntax|Reference|Eval|URI)Error$/.test(n.callee.name);

export function errorDetails(project: Project): void {
	// (TypeScript asks for the class before it reads one of its fields.)
	const isPlain = project.files.some((f) => f.untyped);
	const own = ownFields(project, true);
	const declared = ownFields(project, false);
	const caught = project.files.flatMap((f) => caughtFields(f.program));
	project.caughtDetails = new Set(caught.filter((name) => !declared.includes(name)));
	project.errorDetails = new Set(isPlain ? [...own, ...caught] : []);
	const made = new Set<B.NewExpression>();
	const details = new Set<string>();
	const { file, all } = { file: project.files[0], all: project.files };
	for (const { program } of all) {
		const errors = find(
			program,
			(n): n is B.VariableDeclarator =>
				n.type === 'VariableDeclarator' && !!n.init && isErrorMade(plain(n.init)),
		);
		if (errors.length) {
			const bindings = new Bindings(program);
			for (const v of errors) {
				const uses = new Set(bindings.of(v.id)?.uses.map((u) => u.id));
				const stores = find(
					program,
					(n): n is B.AssignmentExpression => n.type === 'AssignmentExpression',
				).flatMap(({ left }) => {
					if (left.type !== 'MemberExpression') return [];
					const at = plain(left.object);
					const name = uses.has(at as B.Identifier) ? nameIn(left) : null;
					return name && !OWN.test(name) ? [name] : [];
				});
				if (!stores.length) continue;
				made.add(plain(v.init as B.Node) as B.NewExpression);
				for (const name of stores) details.add(name);
			}
		}
		for (const c of find(program, (n): n is B.CallExpression => n.type === 'CallExpression')) {
			const { callee, arguments: args } = c;
			const [target, given] = args;
			if (callee.type !== 'MemberExpression' || nameIn(callee) !== 'assign') continue;
			if (callee.object.type !== 'Identifier' || callee.object.name !== 'Object') continue;
			if (!isErrorMade(target) || given?.type !== 'ObjectExpression' || args.length > 2) continue;
			const names = given.properties.map((p) => (p.type === 'SpreadElement' ? null : keyName(p)));
			if (!names.every((n) => n !== null)) continue;
			made.add(target);
			for (const name of names) if (name && !OWN.test(name)) details.add(name);
		}
	}
	if (!made.size || !file) return;
	const name = project.names.fresh('DetailedError');
	const fields = [...details].map((d) => `${d}?: any;`).join(' ');
	const cls = statement(`class ${name} extends Error { ${fields} }`) as B.ClassDeclaration;
	file.program.body.push(cls);
	project.errorDetails = new Set([...project.errorDetails, ...details]);
	for (const e of made) e.callee = id(name);
	for (const f of all)
		if (find(f.program, (n): n is B.NewExpression => made.has(n as B.NewExpression)).length)
			project.share(file, f, [name]);
}
