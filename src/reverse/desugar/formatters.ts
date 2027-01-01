// `new Intl.NumberFormat(locale, options)` `new Intl.DateTimeFormat(...)` and `new Intl.Collator(...)`: a formatter is what its
// `format` does, so each call of it becomes `x.toLocaleString(locale, options)` marked with the kind
// of value it takes, and a constant that only held the formatter is dropped.
import type * as B from '@babel/types';
import { ownNamesOf } from './globals';
import type { HandFile, Project } from './files';
import { call, copyOf, find, id, keyName, member, rewrite, typed } from './rewrite';
import { arrow, keyword } from './support-call';

/** What a call formats, when a formatter said it. */
export type Formatting = B.CallExpression & { formats?: 'number' | 'date' };

const KINDS = { NumberFormat: 'number', DateTimeFormat: 'date', Collator: 'text' } as const;

type Kind = (typeof KINDS)[keyof typeof KINDS];

/** The method that a formatter is used for. */
const methodOf = (kind: Kind): string => (kind === 'text' ? 'compare' : 'format');

interface Formatter {
	readonly kind: Kind;
	readonly args: readonly B.Node[];
}

const typedName = (name: string): B.Identifier => ({
	...id(name),
	typeAnnotation: typed(keyword('String')),
});

export function formatters(project: Project): void {
	for (const file of project.files) if (!ownNamesOf(file).has('Intl')) one(project, file);
}

function read(e: B.Node | null | undefined): Formatter | null {
	if (e?.type !== 'NewExpression' && e?.type !== 'CallExpression') return null;
	const c = e.callee;
	if (c.type !== 'MemberExpression' || c.computed || c.object.type !== 'Identifier') return null;
	if (c.object.name !== 'Intl' || c.property.type !== 'Identifier') return null;
	const kind = KINDS[c.property.name as 'NumberFormat'];
	return kind ? { kind, args: e.arguments } : null;
}

function one(project: Project, { program }: HandFile): void {
	const held = new Map<string, Formatter>();
	const names = find(program, (n): n is B.Identifier => n.type === 'Identifier');
	const formats = (parent: B.Node | null, key: string, kind: Kind): boolean =>
		key === 'object' &&
		parent?.type === 'MemberExpression' &&
		!parent.computed &&
		parent.property.type === 'Identifier' &&
		parent.property.name === methodOf(kind);
	for (const v of find(
		program,
		(n): n is B.VariableDeclarator => n.type === 'VariableDeclarator',
	)) {
		const formatter = read(v.init);
		if (!formatter || v.id.type !== 'Identifier') continue;
		const { name } = v.id;
		// Every other mention must be `name.format`.
		let uses = 0;
		rewrite(program, (n, parent, key) => {
			if (n.type === 'Identifier' && n.name === name && formats(parent, key, formatter.kind))
				uses++;
		});
		if (uses === names.filter((i) => i.name === name).length - 1) held.set(name, formatter);
	}
	const formatterOf = (e: B.Node): Formatter | null =>
		e.type === 'Identifier' ? (held.get(e.name) ?? null) : read(e);
	rewrite(program, (n) => {
		if (n.type === 'VariableDeclaration') {
			const left = n.declarations.filter((d) => d.id.type !== 'Identifier' || !held.has(d.id.name));
			if (left.length === n.declarations.length) return;
			return left.length ? { ...n, declarations: left } : ({ type: 'EmptyStatement' } as B.Node);
		}
		if (n.type === 'ExportNamedDeclaration' && n.declaration?.type === 'VariableDeclaration')
			if (
				n.declaration.declarations.every((d) => d.id.type === 'Identifier' && held.has(d.id.name))
			)
				return { type: 'EmptyStatement' } as B.EmptyStatement;
		const target = n.type === 'CallExpression' ? n.callee : n;
		if (target.type !== 'MemberExpression' || target.computed) return;
		const formatter = formatterOf(target.object);
		if (!formatter || keyName({ key: target.property } as B.Node) !== methodOf(formatter.kind))
			return;
		const { kind, args } = formatter;
		if (kind === 'text') {
			const compared = (a: B.Expression, b: B.Expression): B.Expression =>
				call(member(a, 'localeCompare'), [b, ...(copyOf(args) as B.Expression[])]);
			if (n.type === 'CallExpression') {
				const [a, b] = n.arguments as B.Expression[];
				return a && b ? compared(a, b) : undefined;
			}
			const [a, b] = [project.names.fresh('a'), project.names.fresh('b')];
			return arrow([typedName(a), typedName(b)], compared(id(a), id(b)));
		}
		const made = (value: B.Expression): B.Node =>
			Object.assign(call(member(value, 'toLocaleString'), copyOf(args) as B.Expression[]), {
				formats: kind,
			});
		if (n.type === 'CallExpression') {
			const [value] = n.arguments;
			return value && value.type !== 'SpreadElement' ? made(value as B.Expression) : undefined;
		}
		// `xs.map(f.format)`.
		const name = project.names.fresh('value');
		return arrow([id(name)], made(id(name)));
	});
}
