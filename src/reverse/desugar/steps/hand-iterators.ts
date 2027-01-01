// Iterators written by hand: an object with `next()`, as a class or as a literal
// (`return { next: () => ({ value: i++, done: i > n }) }`). A literal becomes a class of its own,
// which takes what it uses of the function around it. Each gets the member that a loop goes by.
import type * as B from '@babel/types';
import { spanOf } from '../../source';
import type { HandFile } from '../files';
import { localClasses } from '../local-classes';
import {
	bindsThis,
	find,
	id,
	isFunction,
	isNode,
	keyName,
	member,
	rewrite,
	self,
} from '../rewrite';
import type { Binding } from './bindings';
import { capturesOf, hold } from './captures';
import { code } from './code';
import type { Model, Need } from './model';
import { givesSteps, stepLiterals } from './symbols';

type Member = B.ClassBody['body'][number];

const PLAIN_NAMES = { next: 'takeNext', return: 'takeReturn', throw: 'takeThrow' } as const;

/** The function a member of an object is. */
const functionOf = (p: B.Node): B.Function | null => {
	if (p.type === 'ObjectMethod' || p.type === 'ClassMethod') return p.kind === 'method' ? p : null;
	const { value } = p as { value?: B.Node };
	return (p.type === 'ObjectProperty' || p.type === 'ClassProperty') && value && isFunction(value)
		? value
		: null;
};

const nextOf = (members: readonly B.Node[]): B.Function | null => {
	const m = members.find((p) => keyName(p) === 'next');
	return m ? functionOf(m) : null;
};

export function handIterators(model: Model): void {
	for (const { file, node } of model.classes) {
		const next = nextOf(node.body.body);
		const self = node.implements?.some(
			(i) =>
				i.type === 'TSExpressionWithTypeArguments' &&
				i.expression.type === 'Identifier' &&
				/Iterator$/.test(i.expression.name),
		);
		if (next && (self || givesSteps(next))) protocol(model, file, node);
	}
	for (const file of model.project.files) {
		const left = new Set<B.Node>();
		for (;;) {
			const o = find(
				file.program,
				(n): n is B.ObjectExpression => n.type === 'ObjectExpression' && !left.has(n),
			)
				.reverse()
				.find((n) => {
					const next = nextOf(n.properties);
					return next !== null && givesSteps(next);
				});
			if (!o) break;
			if (!literal(model, file, o)) left.add(o);
			model.changed();
		}
	}
}

/** Names the members of an iterator class as loops call them, and adds the ones it has not. */
function protocol(model: Model, file: HandFile, cls: B.ClassDeclaration): void {
	const { names } = model;
	const has = (key: string): boolean => cls.body.body.some((m) => keyName(m) === key);
	const closes = has('return');
	const throws = has('throw');
	for (const m of cls.body.body) {
		const key = keyName(m);
		const f = functionOf(m);
		if (!f || !key || !Object.hasOwn(PLAIN_NAMES, key)) continue;
		(m as B.ClassMethod).key = id(names[PLAIN_NAMES[key as 'next']]);
		stepLiterals(model, f);
		for (const p of f.params) if (p.type === 'Identifier') p.optional = true;
	}
	model.needs.add('step');
	model.needs.add('takeNext');
	if (closes) model.needs.add('finish');
	const takes = nextTakes(cls, names.takeNext);
	// Which of the others something calls shows once every use is written.
	model.later.push(() => {
		const need = (n: Need, text: string): string => (model.needs.has(n) ? text : '');
		const [made] = code(
			`class C {
				public $current: any;
				${takes ? 'public $sent: any;' : need('sent', 'public $sent: any;')}
				${closes ? 'private finished: boolean = false;' : ''}
				$moveNext(): boolean {
					${closes ? 'this.finished = true;' : ''}
					const step: $Step = this.$takeNext(${takes ? 'this.$sent' : ''});
					${closes ? 'this.finished = step.done;' : ''}
					this.$current = step.value;
					return !step.done;
				}
				${need('finish', `$finish(): boolean { ${closes ? 'if (!this.finished) { this.finished = true; this.$takeReturn(); }' : ''} return false; }`)}
				${closes ? '' : need('takeReturn', '$takeReturn(value?: any): $Step { this.$finish(); return new $Step(true, value); }')}
				${throws ? '' : need('fail', `$fail(message: ${model.keepsErrors ? 'any' : 'string'}): boolean { throw ${model.keepsErrors ? 'message' : 'new Error(message)'}; }`)}
				${throws ? '' : need('takeThrow', '$takeThrow(message: any): $Step { this.$fail(message); return new $Step(true); }')}
			}`,
			{ ...names, Step: names.step },
		) as [B.ClassDeclaration];
		const members = [...cls.body.body, ...made.body.body];
		const isField = (m: Member): boolean => m.type === 'ClassProperty' && !functionOf(m);
		cls.body.body = [...members.filter(isField), ...members.filter((m) => !isField(m))];
	});
	model.add({
		...{ file, node: null, className: cls.id?.name ?? '', lazy: true, closes },
		owner: null,
	});
	model.changed();
}

const nextTakes = (cls: B.Class, name: string): boolean => {
	const m = cls.body.body.find((x) => keyName(x) === name);
	return !!m && (functionOf(m)?.params.length ?? 0) > 0;
};

/** The class of an object with `next`, and the `new` that takes its place. */
function literal(model: Model, file: HandFile, o: B.ObjectExpression): boolean {
	if (o.properties.some((p) => p.type === 'SpreadElement' || keyName(p) === null)) return false;
	const names = model.scope(file);
	const around = functionAround(file, o);
	const all = capturesOf(model, file, o);
	// `const it = { next() { ... }, [Symbol.iterator]() { return it; } }` is itself.
	const own = all.values.filter((b) => b.node.type === 'VariableDeclarator' && b.node.init === o);
	const inside = new Set<B.Node>(find(o, isNode));
	// One that only this object goes on to use is a field of it, whatever it changes to.
	const alone = (b: Binding): boolean =>
		b.fn === around.fn && b.loop === around.loop && b.uses.every((u) => inside.has(u.id));
	for (const b of all.changing) {
		if (own.includes(b) || alone(b)) continue;
		if (!hold(model, file, b)) {
			file.bag.error(
				'subset',
				`An iterator that shares the changing variable ${b.name} with a loop header or a pattern has no VBA form: declare it on its own before the loop`,
				spanOf(o),
			);
			return false;
		}
		// The names have moved: the object is read again.
		return literal(model, file, o);
	}
	const values = all.values.filter((b) => !own.includes(b));
	const className = model.project.names.fresh('ValueSteps');
	const taken = new Set(o.properties.map((p) => keyName(p) ?? ''));
	const fields = new Map<Binding, string>();
	const fresh = (base: string): string => {
		let name = base;
		while (taken.has(name)) name += 'Given';
		taken.add(name);
		return name;
	};
	for (const b of values) fields.set(b, fresh(b.name));
	const usesOwner = o.properties.some((p) => outerThis(p));
	const owner = usesOwner ? fresh('owner') : null;
	const args: B.Expression[] = [];
	const params: B.Identifier[] = [];
	const setup: B.Statement[] = [];
	const body: Member[] = [];
	const field = (name: string, value: B.Expression, type: B.TSType): void => {
		const [made] = code('class C { public $name: $type; }', { name, type }) as [B.ClassDeclaration];
		body.push(...made.body.body);
		const given = `${name}Given`;
		params.push({
			...id(given),
			typeAnnotation: { type: 'TSTypeAnnotation', typeAnnotation: type },
		} as B.Identifier);
		setup.push(...code('this.$name = $given;', { name, given }));
		args.push(value);
	};
	if (owner) field(owner, self(), model.kinds.ownerType(file, o));
	for (const [b, name] of fields) field(name, id(b.name), model.types.variable(file, b));
	for (const p of o.properties) {
		const key = keyName(p) as string;
		if (p.type === 'ObjectProperty' && !functionOf(p))
			field(key, p.value as B.Expression, model.types.of(file, p.value));
	}
	for (const p of o.properties) {
		const f = functionOf(p) ?? (p.type === 'ObjectMethod' ? p : null);
		if (!f) continue;
		if (owner && f.type === 'ArrowFunctionExpression') replaceThis(f, () => member(self(), owner));
		rewrite(f, (n) => {
			const b = names.of(n);
			if (!b) return;
			if (n.type === 'ObjectProperty') return;
			if (own.includes(b)) return self();
			const name = fields.get(b);
			return name === undefined ? undefined : member(self(), name);
		});
		const block =
			f.body.type === 'BlockStatement' ? f.body : { ...blockOf(f.body as B.Expression) };
		body.push({
			...f,
			type: 'ClassMethod',
			kind: p.type === 'ObjectMethod' ? p.kind : 'method',
			key: id(keyName(p) as string),
			computed: false,
			static: false,
			body: block,
		} as unknown as B.ClassMethod);
	}
	if (params.length) {
		const [made] = code('class C { constructor() { $setup } }', { setup }) as [B.ClassDeclaration];
		const [constructor] = made.body.body as [B.ClassMethod];
		constructor.params = params;
		body.push(constructor);
	}
	const cls = {
		...{ type: 'ClassDeclaration', id: id(className), superClass: null },
		body: { type: 'ClassBody', body },
	} as unknown as B.ClassDeclaration;
	model.project.note(
		file,
		o,
		`An iterator written as an object is an object of a class of its own, ${className}`,
	);
	file.program.body.push(cls);
	rewrite(file.program, (n) =>
		n === o
			? ({ type: 'NewExpression', callee: id(className), arguments: args } as B.NewExpression)
			: undefined,
	);
	for (const n of find(
		file.program,
		(x): x is B.VariableDeclarator => x.type === 'VariableDeclarator',
	))
		if (own.some((b) => b.node === n)) delete (n.id as B.Identifier).typeAnnotation;
	model.changed();
	protocol(model, file, cls);
	return true;
}

const blockOf = (e: B.Expression): B.BlockStatement =>
	({
		type: 'BlockStatement',
		body: [{ type: 'ReturnStatement', argument: e }],
		directives: [],
	}) as unknown as B.BlockStatement;

/** Whether a member written as an arrow function uses the `this` around the object. */
function outerThis(p: B.Node): boolean {
	const f = functionOf(p);
	if (f?.type !== 'ArrowFunctionExpression') return false;
	let found = false;
	replaceThis(f, () => {
		found = true;
		return null;
	});
	return found;
}

/** Gives `this` another place: `by` makes it, or null to leave it. */
export function replaceThis(f: B.Node, by: () => B.MemberExpression | null): void {
	const made = new Set<B.Node>();
	rewrite(f, (n) => {
		if (made.has(n)) return undefined;
		if (bindsThis(n)) return false;
		if (n.type !== 'ThisExpression') return undefined;
		const next = by();
		if (next) made.add(next.object);
		return next ?? undefined;
	});
}

/** The function and the loop around a node. */
function functionAround(
	file: HandFile,
	target: B.Node,
): { fn: B.Node | null; loop: B.Node | null } {
	let out: { fn: B.Node | null; loop: B.Node | null } = { fn: null, loop: null };
	const down = (n: B.Node, fn: B.Node | null, loop: B.Node | null): void =>
		rewrite(n, (child) => {
			if (child === target) {
				out = { fn, loop };
				return false;
			}
			if (isFunction(child)) down(child, child, null);
			else if (/^(?:For|ForOf|ForIn|While|DoWhile)Statement$/.test(child.type))
				down(child, fn, child);
			else return undefined;
			return false;
		});
	down(file.program, null, null);
	return out;
}

/** An object that makes iterators, `{ [Symbol.iterator]() { ... } }`, is an object of a class. */
export function iterableLiterals(model: Model): void {
	const { iterate, iterateAsync } = model.names;
	const makes = (n: B.Node): n is B.ObjectExpression =>
		n.type === 'ObjectExpression' &&
		n.properties.some((p) => [iterate, iterateAsync].includes(keyName(p) ?? ''));
	for (const file of model.project.files) {
		const all = find(file.program, makes);
		if (!all.length) continue;
		for (const n of find(
			file.program,
			(x): x is B.VariableDeclarator => x.type === 'VariableDeclarator',
		))
			// Its type is that class, not the `Iterable<T>` it is declared with.
			if (n.init && makes(n.init)) delete (n.id as B.Identifier).typeAnnotation;
		for (const o of all)
			for (;;) {
				const b = capturesOf(model, file, o).changing[0];
				if (!b || !hold(model, file, b)) break;
			}
	}
	localClasses(model.project, makes);
	model.changed();
}
