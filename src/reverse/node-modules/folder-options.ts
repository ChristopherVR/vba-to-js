// `readdirSync(path, { withFileTypes: true })` gives entries and `{ recursive: true }` all that is
// inside, so each is a function of its own here. A text as the options names an encoding.
import type * as B from '@babel/types';
import { find, id, keyName, rewrite } from '../desugar/rewrite';

const READS = /^readdir(?:Sync)?$/;

type Named = B.ObjectProperty | B.ImportSpecifier;

/** The name of the function that reads as the options say, or null for what has none. */
function readerOf(name: string, options: B.Node): string | null {
	const end = name.endsWith('Sync') ? 'Sync' : '';
	if (options.type === 'StringLiteral') return name;
	if (options.type !== 'ObjectExpression') return null;
	const on: string[] = [];
	for (const p of options.properties) {
		if (p.type !== 'ObjectProperty') return null;
		const key = keyName(p);
		if (key === 'encoding' && p.value.type === 'StringLiteral') continue;
		if (p.value.type !== 'BooleanLiteral' || !key) return null;
		if (p.value.value) on.push(key);
	}
	if (on.length > 1) return null;
	const [only] = on;
	if (only === undefined) return name;
	if (only === 'withFileTypes') return `readdirEntries${end}`;
	return only === 'recursive' ? `readdirTree${end}` : null;
}

/** The name that an import or a pattern takes, if it is one of these. */
const taken = (p: B.Node): string | null => {
	const name =
		p.type === 'ImportSpecifier'
			? keyName({ key: p.imported } as unknown as B.Node)
			: p.type === 'ObjectProperty'
				? keyName(p)
				: null;
	return name !== null && READS.test(name) ? name : null;
};

const localOf = (p: Named): B.Node => (p.type === 'ImportSpecifier' ? p.local : p.value);

/** Names the function for each reading of a folder by what its options ask for. */
export function folderOptions(program: B.Program): void {
	const lists = find(
		program,
		(n): n is B.ObjectPattern | B.ImportDeclaration =>
			n.type === 'ObjectPattern' || n.type === 'ImportDeclaration',
	).map((n) => (n.type === 'ObjectPattern' ? n.properties : n.specifiers) as B.Node[]);
	/** Adds the name beside the one that the file takes of the module. */
	const take = (local: string, reader: string): boolean => {
		for (const list of lists) {
			const own = list.find((p): p is Named => {
				const at = taken(p) === null ? null : localOf(p as Named);
				return at?.type === 'Identifier' && at.name === local;
			});
			if (!own) continue;
			const isThere = list.some((p) => {
				const at = /^(?:ObjectProperty|ImportSpecifier)$/.test(p.type) ? localOf(p as Named) : null;
				return at?.type === 'Identifier' && at.name === reader;
			});
			if (isThere) return true;
			list.push(
				(own.type === 'ImportSpecifier'
					? { type: 'ImportSpecifier', imported: id(reader), local: id(reader) }
					: {
							...{ type: 'ObjectProperty', key: id(reader), value: id(reader) },
							...{ computed: false, shorthand: true },
						}) as unknown as B.Node,
			);
			return true;
		}
		return false;
	};
	rewrite(program, (n) => {
		if (n.type !== 'CallExpression') return undefined;
		const { callee } = n;
		const [, options] = n.arguments;
		if (!options) return undefined;
		if (callee.type === 'MemberExpression') {
			const name = keyName({
				key: callee.property,
				computed: callee.computed,
			} as unknown as B.Node);
			const reader = name !== null && READS.test(name) ? readerOf(name, options) : null;
			if (reader === null) return undefined;
			callee.property = id(reader);
			callee.computed = false;
			n.arguments.splice(1, 1);
		} else if (callee.type === 'Identifier') {
			const named = lists.flat().find((p): p is Named => {
				const at = taken(p) === null ? null : localOf(p as Named);
				return at?.type === 'Identifier' && at.name === callee.name;
			});
			const name = named && taken(named);
			const reader = name ? readerOf(name, options) : null;
			if (!name || reader === null) return undefined;
			if (reader !== name) {
				if (!take(callee.name, reader)) return undefined;
				n.callee = id(reader);
			}
			n.arguments.splice(1, 1);
		}
		return undefined;
	});
}
