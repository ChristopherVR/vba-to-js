// `var circle = Object.create(Shape)`, where `Shape` is an object literal of the file: an object that
// has what `Shape` has. The literal becomes the one object of a class, and the others are of it too.
// `var Square = Object.create(Shape)` with members put on it, and made into others, extends it.
import type * as B from '@babel/types';
import type { NameAllocator } from '../names-alloc';
import { plain } from '../array-changes';
import { memberOf } from './prototype-mixins';
import type { HandFile } from './files';
import { find, id, isFunction, keyName, rewrite, variable } from './rewrite';

const nameOf = (n: B.Node | null | undefined): string | null =>
	n?.type === 'Identifier' ? n.name : null;

const memberName = (e: B.MemberExpression): string | null =>
	keyName({ key: e.property, computed: e.computed } as unknown as B.Node);

const isCall = (n: B.Node): n is B.CallExpression => n.type === 'CallExpression';

/** `Shape` of `Object.create(Shape)`. */
function createdOf(n: B.Node | null | undefined, isDescribed = false): string | null {
	const e = n && plain(n);
	if (e?.type !== 'CallExpression' || e.arguments.length !== (isDescribed ? 2 : 1)) return null;
	const f = e.callee;
	return f.type === 'MemberExpression' &&
		nameOf(f.object) === 'Object' &&
		memberName(f) === 'create'
		? nameOf(e.arguments[0])
		: null;
}

type Member = B.ClassBody['body'][number];

/** An object that others are made from. */
interface Model {
	readonly base: string | null;
	readonly members: Member[];
	readonly at: B.Statement;
	readonly cls: string;
	readonly given: Set<B.Statement>;
}

export function objectPrototypes(files: readonly HandFile[], names: NameAllocator): void {
	for (const { program } of files) {
		const asked = new Set(
			find(program, isCall).flatMap((n) => createdOf(n) ?? createdOf(n, true) ?? []),
		);
		if (!asked.size) continue;
		const models = new Map<string, Model>();
		for (const s of program.body) {
			const [v, other] = s.type === 'VariableDeclaration' ? s.declarations : [];
			const name = nameOf(v?.id);
			if (!v?.init || other || !name || !asked.has(name)) continue;
			const described = createdOf(v.init, true);
			const base = createdOf(v.init) ?? described;
			const own = described ? describedBy(plain(v.init) as B.CallExpression) : [];
			const members = base ? (models.has(base) ? own : null) : membersOf(plain(v.init));
			if (!members) continue;
			const cls = names.fresh(`${name}Object`);
			models.set(name, { base, members, at: s, cls, given: new Set() });
		}
		for (const s of program.body) put(s, models);
		for (const name of changed(program, models)) drop(name, models);
		if (models.size) write(program, models);
	}
}

/** The members of a literal; null where one is no function and no plain value. */
function membersOf(e: B.Node): Member[] | null {
	if (e.type !== 'ObjectExpression') return null;
	const out = e.properties.map((p) => {
		const name = p.type === 'SpreadElement' ? null : keyName(p);
		const value = p.type === 'ObjectProperty' ? plain(p.value) : p;
		return name !== null && isShared(value) ? memberOf(name, value, false) : null;
	});
	return out.every((m) => !!m) ? out : null;
}

/** The members that `Object.create(Shape, { area: { value: function () { ... } } })` adds. */
function describedBy(e: B.CallExpression): Member[] | null {
	const how = e.arguments[1] && plain(e.arguments[1]);
	if (how?.type !== 'ObjectExpression') return null;
	const out = how.properties.map((p) => {
		const name = p.type === 'ObjectProperty' ? keyName(p) : null;
		const parts = p.type === 'ObjectProperty' ? plain(p.value) : null;
		if (name === null || parts?.type !== 'ObjectExpression') return null;
		const all = new Map(
			parts.properties.map((x) => [
				x.type === 'SpreadElement' ? null : keyName(x),
				x.type === 'ObjectProperty' ? plain(x.value) : x,
			]),
		);
		const value = all.get('value');
		const isKnown = [...all.keys()].every((k) =>
			/^(?:value|writable|enumerable|configurable)$/.test(k ?? ''),
		);
		return value && isKnown && isShared(value) ? memberOf(name, value, false) : null;
	});
	return out.every((m) => !!m) ? out : null;
}

/** Whether a value may stand in each object: a list would be another one in each. */
const isShared = (v: B.Node): boolean =>
	v.type === 'ObjectMethod' ||
	isFunction(v) ||
	/^(?:String|Numeric|Boolean|Null)Literal$/.test(v.type);

/** `Square.area = function () { ... };` at the top of the file. */
function put(s: B.Statement, models: ReadonlyMap<string, Model>): void {
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'AssignmentExpression' || e.operator !== '=') return;
	if (e.left.type !== 'MemberExpression') return;
	const model = models.get(nameOf(e.left.object) ?? '');
	const name = memberName(e.left);
	const value = plain(e.right);
	if (!model || name === null || !isShared(value)) return;
	const at = model.members.findIndex((m) => keyName(m) === name);
	if (at >= 0) model.members.splice(at, 1);
	model.members.push(memberOf(name, value, false));
	model.given.add(s);
}

/** The objects that get members in another place, or are replaced: each then has what it has then. */
function changed(program: B.Program, models: ReadonlyMap<string, Model>): Set<string> {
	const given = new Set<B.Node>([...models.values()].flatMap((m) => [...m.given]));
	const out = new Set<string>();
	rewrite(program, (n) => {
		if (given.has(n)) return false;
		const to =
			n.type === 'AssignmentExpression'
				? n.left
				: n.type === 'UpdateExpression'
					? n.argument
					: null;
		const name = nameOf(to?.type === 'MemberExpression' ? to.object : to);
		if (name && models.has(name)) out.add(name);
		return undefined;
	});
	return out;
}

function drop(name: string, models: Map<string, Model>): void {
	models.delete(name);
	for (const [other, { base }] of models) if (base === name) drop(other, models);
}

function write(program: B.Program, models: ReadonlyMap<string, Model>): void {
	const made = (cls: string): B.NewExpression =>
		({ type: 'NewExpression', callee: id(cls), arguments: [] }) as unknown as B.NewExpression;
	for (const { base, members } of models.values())
		for (const m of base ? members : [])
			rewrite(m, (n) => {
				// `Shape.describe.call(this, 1)`
				if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return undefined;
				const { object: f } = n.callee;
				if (memberName(n.callee) !== 'call' || n.arguments[0]?.type !== 'ThisExpression')
					return undefined;
				if (f.type !== 'MemberExpression' || nameOf(f.object) !== base) return undefined;
				const callee = { ...f, object: { type: 'Super' } } as B.MemberExpression;
				return { ...n, callee, arguments: n.arguments.slice(1) } as B.CallExpression;
			});
	program.body = program.body.flatMap((s) => {
		if ([...models.values()].some((m) => m.given.has(s))) return [];
		const [name, model] = [...models].find(([, m]) => m.at === s) ?? [];
		if (!name || !model) return [s];
		const cls = {
			...{ type: 'ClassDeclaration', id: id(model.cls), loc: s.loc },
			superClass: model.base ? id((models.get(model.base) as Model).cls) : null,
			body: { type: 'ClassBody', body: model.members, named: 'Object' },
		} as unknown as B.ClassDeclaration;
		return [cls, variable('const', name, made(model.cls)) as B.Statement];
	});
	rewrite(program, (n) => {
		const model = models.get(createdOf(n) ?? '');
		if (model) return made(model.cls);
		// `Shape.isPrototypeOf(x)`
		if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return undefined;
		const of = models.get(nameOf(n.callee.object) ?? '');
		const [x] = n.arguments;
		return of && x && memberName(n.callee) === 'isPrototypeOf'
			? ({ type: 'BinaryExpression', operator: 'instanceof', left: x, right: id(of.cls) } as B.Node)
			: undefined;
	});
}
