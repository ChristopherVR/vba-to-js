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

/** The fields of the classes of the program that extend an error: others are without them. */
function ownFields(project: Project): string[] {
	const classes = project.classes();
	const isOne = (name: string, depth = 0): boolean => {
		if (/^(?:\w*Error)$/.test(name) && !classes.some((c) => c.name === name)) return true;
		const above = classes.find((c) => c.name === name)?.node.superClass;
		return above?.type === 'Identifier' && depth < 9 && isOne(above.name, depth + 1);
	};
	return classes
		.filter((c) => isOne(c.name))
		.flatMap((c) =>
			c.node.body.body.flatMap((m) =>
				m.type === 'ClassProperty' && !m.static ? [keyName(m) ?? ''] : [],
			),
		)
		.filter((n) => n && !OWN.test(n));
}

export function errorDetails(project: Project): void {
	// (TypeScript asks for the class before it reads one of its fields.)
	const isPlain = project.files.some((f) => f.untyped);
	project.errorDetails = new Set(isPlain ? ownFields(project) : []);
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
