// VBA does not tell `KEY` from `key`. A local whose name differs from one of the module's own only by
// case hides it, so where code uses both, the local gets a name of its own.
import type * as B from '@babel/types';
import { locals } from './async-names';
import { declared, type Project } from './files';
import { find, isFunction, rewrite } from './rewrite';
import { patternNames } from './steps/bindings';

/** `err('no')`: Excel refuses `Err` as the name of a function or a constant of a module. */
function errNames(project: Project): void {
	const names = new Map<string, string>();
	for (const file of project.files)
		for (const s of file.program.body) {
			const d = declared(s);
			const ids =
				d.type === 'FunctionDeclaration'
					? [d.id]
					: d.type === 'VariableDeclaration'
						? d.declarations.map((x) => x.id)
						: [];
			for (const i of ids) {
				if (i?.type !== 'Identifier' || !/^err$/i.test(i.name)) continue;
				if (!names.has(i.name)) names.set(i.name, project.names.fresh(`${i.name}Value`));
				project.note(
					file,
					i,
					`Visual Basic refuses ${i.name} as a name in a module: it is ${names.get(i.name)}`,
				);
			}
		}
	if (names.size) for (const { program } of project.files) rename(program, names);
}

/** What a module declares by name: the identifiers of its functions and variables. */
function topNames(program: B.Program): { id: B.Identifier; isFunction: boolean }[] {
	return program.body.flatMap((s) => {
		const d = declared(s);
		if (d.type === 'FunctionDeclaration') return d.id ? [{ id: d.id, isFunction: true }] : [];
		if (d.type !== 'VariableDeclaration') return [];
		return d.declarations.flatMap(({ id, init }) =>
			id.type === 'Identifier' ? [{ id, isFunction: !!init && isFunction(init) }] : [],
		);
	});
}

/** `const ROMAN = [...]` beside `const roman = (n) => ...`: one of the two gets another name. */
function twins(project: Project): void {
	for (const file of project.files) {
		const seen = new Map<string, { id: B.Identifier; isFunction: boolean }>();
		const names = new Map<string, string>();
		for (const next of topNames(file.program)) {
			const key = next.id.name.toLowerCase();
			const first = seen.get(key);
			if (!first) seen.set(key, next);
			if (!first || first.id.name === next.id.name || names.has(next.id.name)) continue;
			// A function keeps its name, as others may call it.
			const { id } = first.isFunction || !next.isFunction ? next : first;
			if (names.has(id.name)) continue;
			names.set(id.name, project.names.fresh(`${id.name}Value`));
			project.note(
				file,
				id,
				`Visual Basic does not tell ${first.id.name} from ${next.id.name}: ${id.name} is ${names.get(id.name)}`,
			);
		}
		// Other files import it by the name it has here.
		if (names.size) for (const { program } of project.files) rename(program, names);
	}
}

/** `const N = xs.length; let n = 0;` in one function: the later one gets another name. */
function localTwins(project: Project): void {
	for (const { program } of project.files) {
		const top = new Set(topNames(program).map((t) => t.id.name));
		for (const s of program.body) {
			const root = { type: 'File', body: [s] } as unknown as B.Node;
			const outer = find(root, isFunction, (n) => !isFunction(n));
			for (const f of outer) {
				const wrapped = { type: 'File', body: [f] } as unknown as B.Node;
				const seen = new Map<string, string>();
				const names = new Map<string, string>();
				const caught = find(wrapped, (n): n is B.CatchClause => n.type === 'CatchClause');
				const all = [
					...find(wrapped, isFunction).flatMap((x) => locals(x)),
					...caught.flatMap((c) => patternNames(c.param).map((x) => x.name)),
				];
				for (const name of all) {
					const first = seen.get(name.toLowerCase());
					if (first === undefined) seen.set(name.toLowerCase(), name);
					if (first === undefined || first === name || names.has(name)) continue;
					if (!top.has(name)) names.set(name, project.names.fresh(name));
				}
				if (names.size) rename(wrapped, names);
			}
		}
	}
}

export function caseNames(project: Project): void {
	errNames(project);
	twins(project);
	localTwins(project);
	for (const { program } of project.files) {
		const top = new Map<string, string>();
		for (const s of program.body) {
			const d = declared(s);
			if (d.type === 'FunctionDeclaration' && d.id) top.set(d.id.name.toLowerCase(), d.id.name);
			if (d.type !== 'VariableDeclaration') continue;
			for (const { id } of d.declarations)
				if (id.type === 'Identifier') top.set(id.name.toLowerCase(), id.name);
		}
		const names = new Map<string, string>();
		for (const s of program.body)
			for (const f of find(s, isFunction)) {
				const hiding = [...new Set(locals(f))].filter((name) => {
					const own = top.get(name.toLowerCase());
					return own !== undefined && own !== name && !names.has(name);
				});
				if (!hiding.length) continue;
				// The procedure as a whole: what is inside it shares its variables.
				const used = new Set<string>();
				const wrapped = { type: 'File', body: [s] } as unknown as B.Node;
				rewrite(wrapped, (n, _parent, key) => {
					// A function's own name is not a use of it, and the writers keep a local from taking it.
					if (n.type === 'Identifier' && key !== 'id') used.add(n.name);
				});
				for (const name of hiding)
					if (used.has(top.get(name.toLowerCase()) ?? ''))
						names.set(name, project.names.fresh(name));
			}
		if (names.size) rename(program, names);
	}
}

function rename(program: B.Node, names: ReadonlyMap<string, string>): void {
	rewrite(program, (n, parent, key) => {
		if (n.type === 'ObjectProperty' && n.shorthand && n.value.type === 'Identifier')
			n.shorthand = !names.has(n.value.name);
		if (n.type !== 'Identifier') return;
		const { computed } = (parent ?? {}) as { computed?: boolean };
		if ((key === 'property' || key === 'key') && !computed) return;
		n.name = names.get(n.name) ?? n.name;
	});
}
