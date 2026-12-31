// An enum used as a value: `Color[c]` gives a member's name, `Object.values(Mode)` its values. VBA's
// Enum is a type alone, so such a program gets the object that TypeScript makes of the enum, as a
// constant beside it. `Color.Red` stays a member of the Enum.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { constantKind, memberName as nameOf } from './enum-values';
import { exported, id, member, rewrite, typed, variable } from './rewrite';

interface Enum {
	readonly file: HandFile;
	readonly node: B.TSEnumDeclaration;
	/** The name of its object, once something needs it. */
	object: string | null;
}

const isText = (e: B.TSEnumDeclaration): boolean => constantKind(e) === 'text';

/** Whether a name is read as a value there, and not as a type or a declaration. */
function isValue(parent: B.Node | null, key: string): boolean {
	switch (parent?.type) {
		case 'MemberExpression':
		case 'OptionalMemberExpression':
			return key === 'object' && parent.computed === true;
		case 'CallExpression':
		case 'NewExpression':
			return key === 'arguments';
		case 'ForInStatement':
		case 'BinaryExpression':
			return key === 'right';
		case 'VariableDeclarator':
			return key === 'init';
		case 'SpreadElement':
		case 'ReturnStatement':
			return true;
		default:
			return false;
	}
}

/** The members by their value where that is written out: an object has its number keys in order. */
function byValue(members: readonly B.TSEnumMember[]): readonly B.TSEnumMember[] {
	const values = new Map<B.TSEnumMember, number>();
	let next = 0;
	for (const m of members) {
		if (m.initializer?.type === 'NumericLiteral') next = m.initializer.value;
		else if (m.initializer) return members;
		values.set(m, next++);
	}
	return [...members].sort((a, b) => (values.get(a) ?? 0) - (values.get(b) ?? 0));
}

const property = (key: B.Expression, value: B.Expression, computed: boolean): B.ObjectProperty =>
	({ type: 'ObjectProperty', key, value, computed, shorthand: false }) as B.ObjectProperty;

function objectOf(e: B.TSEnumDeclaration): B.ObjectExpression {
	const own = (m: B.TSEnumMember): B.MemberExpression => member(id(e.id.name), nameOf(m));
	// (`Kind.A = 'a'` has no name by its value.)
	const numbers = e.members.filter((m) => m.initializer?.type !== 'StringLiteral');
	const names = byValue(numbers).map((m) =>
		property(own(m), { type: 'StringLiteral', value: nameOf(m) } as B.StringLiteral, true),
	);
	const values = e.members.map((m) => property(id(nameOf(m)), own(m), false));
	return {
		type: 'ObjectExpression',
		properties: [...names, ...values],
	} as B.ObjectExpression;
}

/** `Record<string, string>`, or `Record<string, any>` for the object with names and numbers. */
const typeOf = (e: B.TSEnumDeclaration): B.TSType =>
	({
		type: 'TSTypeReference',
		typeName: id('Record'),
		typeParameters: {
			type: 'TSTypeParameterInstantiation',
			params: [
				{ type: 'TSStringKeyword' },
				{ type: isText(e) ? 'TSStringKeyword' : 'TSAnyKeyword' },
			],
		},
	}) as unknown as B.TSType;

/** Gives `let c = Color.Red` and a field like it the type `Color`. */
function typeFrom(n: B.Node, parent: B.Node | null, enums: ReadonlyMap<string, Enum>): void {
	// (A Const has no type that is an Enum.)
	if (parent?.type === 'VariableDeclaration' && parent.kind === 'const') return;
	const [target, value] =
		n.type === 'VariableDeclarator'
			? [n.id, n.init]
			: n.type === 'AssignmentPattern'
				? [n.left, n.right]
				: n.type === 'ClassProperty'
					? [n, n.value]
					: [null, null];
	if (value?.type !== 'MemberExpression' || value.object.type !== 'Identifier') return;
	const e = enums.get(value.object.name);
	if (!e || value.computed || (target?.type !== 'Identifier' && target?.type !== 'ClassProperty'))
		return;
	target.typeAnnotation ??= typed({
		type: 'TSTypeReference',
		typeName: id(e.node.id.name),
	} as B.TSTypeReference);
}

export function enumObjects(project: Project): void {
	const enums = new Map<string, Enum>();
	for (const file of project.files)
		for (const s of file.program.body) {
			const node = declared(s);
			if (node.type === 'TSEnumDeclaration') enums.set(node.id.name, { file, node, object: null });
		}
	if (!enums.size) return;
	for (const { program } of project.files)
		rewrite(program, (n, parent) => typeFrom(n, parent, enums));
	for (const file of project.files) {
		const used = new Set<Enum>();
		rewrite(file.program, (n, parent, key) => {
			if (n.type === 'MemberExpression' && n.computed && n.object.type === 'Identifier') {
				const e = enums.get(n.object.name);
				const { property: at } = n;
				if (
					e &&
					at.type === 'StringLiteral' &&
					e.node.members.some((m) => nameOf(m) === at.value)
				) {
					n.computed = false;
					n.property = id(at.value);
				}
				return;
			}
			const e = n.type === 'Identifier' ? enums.get(n.name) : undefined;
			if (!e || !isValue(parent, key)) return;
			e.object ??= project.names.fresh(`${e.node.id.name}Members`);
			used.add(e);
			return id(e.object);
		});
		for (const e of used) project.share(e.file, file, [e.object as string]);
	}
	for (const e of enums.values()) if (e.object) declare(e, project);
}

/** Puts the object after the enum. */
function declare(e: Enum, project: Project): void {
	const { body } = e.file.program;
	const at = body.findIndex((s) => declared(s) === e.node);
	const made = variable('const', e.object as string, objectOf(e.node));
	const [d] = made.declarations;
	if (d?.id.type === 'Identifier') d.id.typeAnnotation = typed(typeOf(e.node));
	const others = project.files.some((f) => f !== e.file);
	body.splice(at + 1, 0, others ? exported(made) : made);
	project.note(
		e.file,
		e.node,
		`An enum is no value in VBA: ${e.object} is a Dictionary of its members, for the code that looks one up`,
	);
}
