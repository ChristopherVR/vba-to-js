// `var circle = Object.create(Shape)`, where `Shape` is an object literal of the file: an object that
// has what `Shape` has. The literal becomes the one object of a class, and the others are of it too.
// `var Square = Object.create(Shape)` with members put on it, and made into others, extends it.
import type * as B from '@babel/types';
import type { NameAllocator } from '../names-alloc';
import { plain } from '../array-changes';
import { memberOf } from './prototype-mixins';
import { isMember, memberName, nameOf } from './constructor-bodies';
import type { HandFile } from './files';
import { createdOf, ofObject, prototypeForms, type Member, type Model } from './prototype-forms';
import { call, find, id, isFunction, keyName, member, rewrite, variable } from './rewrite';
import { SharedModels } from './shared-models';
import { expression } from './steps/code';

const isCall = (n: B.Node): n is B.CallExpression => n.type === 'CallExpression';

export function objectPrototypes(files: readonly HandFile[], names: NameAllocator): void {
	for (const { program } of files) prototypeForms(program, names);
	const shared = new SharedModels(files);
	for (const program of shared.inOrder()) {
		const elsewhere = new Set(shared.asked(program));
		const asked = new Set(
			find(program, isCall).flatMap((n) => createdOf(n) ?? createdOf(n, true) ?? []),
		);
		elsewhere.forEach((name) => asked.add(name));
		copiers(program).forEach((name) => asked.add(name));
		const models = shared.taken(program);
		if (asked.size) {
			const isOnlyRead = readsOnly(program);
			program.body = program.body.flatMap((s) => modelled(s, asked, models, names, isOnlyRead));
		}
		for (const s of program.body) put(s, models);
		for (const name of changed(program, models)) drop(name, models);
		for (const name of plainData(models)) drop(name, models);
		if (models.size) write(program, models, elsewhere, names);
		shared.give(program, models);
	}
}

const READS =
	/^(?:length|at|concat|every|filter|find|findIndex|flatMap|forEach|includes|indexOf|join|lastIndexOf|map|reduce|slice|some)$/;

/** Whether every use of a member in a program only reads from the list that it holds. */
function readsOnly(program: B.Program): (key: string) => boolean {
	const kept = new Set<string>();
	rewrite(program, (n, parent, at) => {
		const name = isMember(n) ? memberName(n) : null;
		if (!name) return;
		const isRead = isMember(parent) && at === 'object' && READS.test(memberName(parent) ?? '');
		if (!isRead) kept.add(name);
	});
	return (key) => !kept.has(key);
}

/** `const Shape = { ... }` whose methods say `Object.create(this)`. */
function copiers(program: B.Program): string[] {
	return program.body.flatMap((s) => {
		const [v] = s.type === 'VariableDeclaration' ? s.declarations : [];
		const isCopy = (n: B.Node): n is B.Node =>
			ofObject(n, 'create')?.arguments[0]?.type === 'ThisExpression';
		const isLiteral = v?.init?.type === 'ObjectExpression';
		return isLiteral && find(v.init as B.Node, isCopy).length ? (nameOf(v.id) ?? []) : [];
	});
}

/** Notes the model that a statement declares; what has to stand before it, and the statement. */
function modelled(
	s: B.Statement,
	asked: ReadonlySet<string>,
	models: Map<string, Model>,
	names: NameAllocator,
	isOnlyRead: (key: string) => boolean,
): B.Statement[] {
	const [v, other] = s.type === 'VariableDeclaration' ? s.declarations : [];
	const name = nameOf(v?.id);
	if (!v?.init || other || !name) return [s];
	const isAsked = asked.has(name);
	const init = plain(v.init);
	const described = createdOf(init, true);
	const [to, literal, more] = ofObject(init, 'assign')?.arguments ?? [];
	const filled = literal && !more ? createdOf(to) : null;
	const base = createdOf(init) ?? described ?? filled;
	if (base ? !models.has(base) : !isAsked) return [s];
	const before: B.Statement[] = [];
	// (A list that the objects share is one list.)
	const share = (key: string, value: B.Expression): B.Expression | null => {
		if (!isAsked) return value;
		// (VBA copies an array: one that changes cannot be the same for all.)
		if (value.type !== 'ObjectExpression' && !isOnlyRead(key)) return null;
		const own = names.fresh(name + key.charAt(0).toUpperCase() + key.slice(1));
		before.push(variable('const', own, value));
		return id(own);
	};
	const own = filled ? plain(literal as B.Node) : base ? null : init;
	const members = described
		? describedBy(init as B.CallExpression)
		: own
			? membersOf(own, share)
			: [];
	if (!members) return [s];
	const cls = names.fresh(`${name}Object`);
	models.set(name, { base, members, at: s, cls, given: new Set(), isAsked });
	return [...before, s];
}

/** The members of a literal; null where one is no function and no plain value. */
function membersOf(
	e: B.Node,
	share: (key: string, value: B.Expression) => B.Expression | null,
): Member[] | null {
	if (e.type !== 'ObjectExpression') return null;
	const out = e.properties.map((p) => {
		const name = p.type === 'SpreadElement' ? null : keyName(p);
		const value = p.type === 'ObjectProperty' ? plain(p.value) : p;
		if (name === null) return null;
		if (isShared(value)) return memberOf(name, value, false);
		const one = share(name, value as B.Expression);
		return one && memberOf(name, one, false);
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
	if (!model || model.isForeign || name === null || !isShared(value)) return;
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
		const isField = to?.type === 'MemberExpression';
		const name = nameOf(isField ? to.object : to);
		const model = models.get(name ?? '');
		if (name && model && (model.isAsked || !isField)) out.add(name);
		return undefined;
	});
	return out;
}

/** Objects that hold only data, and so does what is made from them: see parent-objects.ts. */
function plainData(models: ReadonlyMap<string, Model>): string[] {
	const acts = new Set<string>();
	for (const [name, { members }] of models)
		if (members.some((m) => m.type === 'ClassMethod'))
			for (let at: string | null = name; at; at = models.get(at)?.base ?? null) acts.add(at);
	// (What is made from one with methods has them too.)
	const isPlain = (name: string): boolean => {
		for (let at: string | null = name; at; at = models.get(at)?.base ?? null)
			if (acts.has(at)) return false;
		return true;
	};
	return [...models.keys()].filter(isPlain);
}

function drop(name: string, models: Map<string, Model>): void {
	models.delete(name);
	for (const [other, { base }] of models) if (base === name) drop(other, models);
}

/** `Object.create(this)` in a method makes an object of the kind that the method is called on. */
function sameKind(
	models: ReadonlyMap<string, Model>,
	made: (cls: string) => B.NewExpression,
	elsewhere: ReadonlySet<string>,
	names: NameAllocator,
): void {
	const all = [...models];
	const isBelow = (m: Model, name: string): boolean => {
		for (let at: Model | undefined = m; at?.base; at = models.get(at.base))
			if (at.base === name) return true;
		return false;
	};
	for (const [name, model] of all) {
		const below = all.filter(([, m]) => isBelow(m, name)).map(([, m]) => m);
		// (What other files make from it is not known here.)
		const isAlone = !below.length && !elsewhere.has(name);
		for (const m of model.isForeign ? [] : [...model.members])
			rewrite(m, (n) => {
				if (ofObject(n, 'create')?.arguments[0]?.type !== 'ThisExpression') return undefined;
				if (isAlone) return made(model.cls);
				model.maker ??= names.fresh('sameKind');
				return call(member({ type: 'ThisExpression' }, model.maker), []);
			});
		const { maker } = model;
		if (!maker) continue;
		for (const { cls, members } of [...(model.isForeign ? [] : [model]), ...below])
			members.push(
				memberOf(maker, expression('function () { return $it; }', { it: made(cls) }), false),
			);
	}
}

function write(
	program: B.Program,
	models: ReadonlyMap<string, Model>,
	elsewhere: ReadonlySet<string>,
	names: NameAllocator,
): void {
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
	sameKind(models, made, elsewhere, names);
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
		// `Object.getPrototypeOf(x) === Shape`
		if (n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator)) {
			const sides = [n.left, n.right];
			const x = sides.map((e) => ofObject(e, 'getPrototypeOf')?.arguments[0]).find((e) => !!e);
			const of = sides.map((e) => models.get(nameOf(e) ?? '')).find((m) => !!m);
			if (x && of)
				return { ...n, left: member(x as B.Expression, 'constructor'), right: id(of.cls) };
		}
		// `Shape.isPrototypeOf(x)`
		if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return undefined;
		const of = models.get(nameOf(n.callee.object) ?? '');
		const [x] = n.arguments;
		return of && x && memberName(n.callee) === 'isPrototypeOf'
			? ({ type: 'BinaryExpression', operator: 'instanceof', left: x, right: id(of.cls) } as B.Node)
			: undefined;
	});
}
