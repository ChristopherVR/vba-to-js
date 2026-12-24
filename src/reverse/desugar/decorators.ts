// Decorators, applied when the class is translated: VBA runs nothing when a class is declared, but
// what a decorator of the program does to a class can be read from its source. A replaced method
// stays as a private one that the replacement calls; what the decorator does once goes to a static
// block. A decorator whose effect depends on a run (or that is not in the program) is refused.
import type * as B from '@babel/types';
import { spanOf } from '../source';
import { AccessorFields } from './accessor-fields';
import {
	DecoratorFunction,
	NoForm,
	type DecoratedMember,
	type Specialised,
} from './decorator-function';
import type { ClassPlace, Project } from './files';
import { ClassDecorators } from './class-decorators';
import { initialValue } from './initial-value';
import { needs } from './needs';
import { UnusedFunctions } from './unused-functions';
import { givesNothing, Replacement, usesThis } from './replacement';
import { block, call, find, id, keyName, member, run, self } from './rewrite';

type Member = B.ClassBody['body'][number];
type Decorated = Member & { decorators?: B.Decorator[] | null; static?: boolean };

const KIND: Readonly<Record<string, DecoratedMember['kind']>> = {
	get: 'getter',
	set: 'setter',
	method: 'method',
};

/** The order decorators are applied in: methods before fields, static ones first. */
const rank = (m: Decorated): number =>
	(m.type === 'ClassProperty' || m.type === 'ClassPrivateProperty' ? 2 : 0) + (m.static ? 0 : 1);

export class Decorators {
	private readonly sources: UnusedFunctions;
	private readonly classes: ClassDecorators;

	constructor(private readonly project: Project) {
		this.sources = new UnusedFunctions(project);
		this.classes = new ClassDecorators(project);
	}

	apply(): void {
		for (const c of this.project.classes()) {
			new AccessorFields(this.project, c).undecorated();
			this.class(c);
		}
		this.sources.drop();
	}

	private class(c: ClassPlace): void {
		const members = (c.node.body.body as Decorated[]).filter((m) => m.decorators?.length);
		for (const m of c.node.body.body)
			for (const p of 'params' in m ? (m.params as B.Identifier[]) : [])
				if (p.decorators?.length)
					c.file.bag.error(
						'subset',
						'A decorator of a parameter has no VBA form: pass what it provides as an argument',
						spanOf(p),
					);
		const own = c.node.decorators ?? [];
		if (!members.length && !own.length) return;
		const before = [...c.node.body.body];
		const evaluated: B.Statement[] = [];
		const applied: { rank: number; does: B.Statement[] }[] = [];
		const shared: Member[] = [];
		const first: Member[] = [];
		const read = (d: B.Decorator, on: DecoratedMember): Specialised => {
			const found = new DecoratorFunction(this.project, c.name, on, d).read();
			this.sources.used.add(found.source);
			evaluated.push(...found.evaluated);
			shared.push(...found.shared);
			return found;
		};
		try {
			const ofClass = own.map((d) => ({
				d,
				from: read(d, { kind: 'class', name: c.name, isStatic: false, isPrivate: false }),
			}));
			for (const m of members) {
				const on = this.describe(m);
				const does: B.Statement[] = [];
				const found = (m.decorators ?? []).map((d) => ({ d, from: read(d, on) }));
				m.decorators = null;
				for (const { d, from } of found.reverse()) {
					this.noTarget(from, d);
					does.push(...from.applied);
					this.member(c, m, on, from, d);
					for (const f of from.initializers) first.push(...this.initializer(c, m, f, d));
				}
				applied.push({ rank: rank(m), does });
			}
			c.node.decorators = null;
			for (const { d, from } of ofClass.reverse()) {
				applied.push({ rank: 9, does: this.classes.withoutSeal(c, from) });
				this.classes.replace(c, from, d);
			}
		} catch (error) {
			if (!(error instanceof NoForm)) throw error;
			c.file.bag.error(
				'subset',
				`A decorator has no VBA form here, as ${error.message}`,
				spanOf(error.node),
			);
			c.node.body.body = before;
			for (const m of members) m.decorators = null;
			c.node.decorators = null;
			new AccessorFields(this.project, c).undecorated();
			return;
		}
		this.project.note(
			c.file,
			own[0] ?? (members[0] as B.Node),
			`The decorators of ${c.name} are applied in the code: VBA runs none when a class is declared`,
		);
		const does = [...evaluated, ...applied.sort((a, b) => a.rank - b.rank).flatMap((a) => a.does)];
		const start = does.length ? [{ type: 'StaticBlock', body: does } as B.StaticBlock] : [];
		c.node.body.body.unshift(...shared, ...start, ...first);
		for (const file of this.sources.homes()) needs(this.project, file, c.file, c.node.body.body);
	}

	/** What is decorated is a member, which is no value in VBA (`all.set(name, target)`). */
	private noTarget(from: Specialised, at: B.Decorator): void {
		const left = [...from.applied, ...from.shared, ...from.initializers.map((f) => f.body)];
		const isUse = (n: B.Node): n is B.Node => from.isTarget(n) || from.targetPart(n) !== null;
		if (left.some((n) => find(n, isUse).length > 0))
			throw new NoForm(
				at,
				'it keeps what it decorates as a value: keep the name of it, and call it on an object',
			);
	}

	private describe(m: Decorated): DecoratedMember {
		const isPrivate = m.type === 'ClassPrivateMethod' || m.type === 'ClassPrivateProperty';
		const name = keyName(m);
		if (name === null) throw new NoForm(m, 'the name of the member is not known: give it a name');
		return {
			kind:
				m.type === 'ClassMethod' || m.type === 'ClassPrivateMethod'
					? (KIND[m.kind] ?? 'method')
					: m.type === 'ClassAccessorProperty'
						? 'accessor'
						: 'field',
			name: isPrivate ? `#${name}` : name,
			isStatic: !!m.static,
			isPrivate,
		};
	}

	/** Applies what the decorator gives back to one member. */
	private member(
		c: ClassPlace,
		m: Decorated,
		on: DecoratedMember,
		from: Specialised,
		at: B.Decorator,
	): void {
		if (m.type === 'ClassAccessorProperty') {
			new AccessorFields(this.project, c).decorate(m, from, at);
			return;
		}
		const { gives } = from;
		if (!gives) return;
		if (
			gives.type !== 'FunctionExpression' &&
			gives.type !== 'ArrowFunctionExpression' &&
			(gives as B.Node).type !== 'FunctionDeclaration'
		)
			throw new NoForm(
				at,
				'what it gives back is not written there as a function: write it in the return',
			);
		if (m.type === 'ClassMethod' || m.type === 'ClassPrivateMethod')
			this.method(c, m, on, from, at);
		else this.field(c, m as B.ClassProperty, from, at);
	}

	private method(
		c: ClassPlace,
		m: B.ClassMethod | B.ClassPrivateMethod,
		on: DecoratedMember,
		from: Specialised,
		at: B.Decorator,
	): void {
		const method = m as B.ClassMethod;
		const name = this.project.names.fresh(`${on.name.replace('#', '')}Original`);
		const returns =
			method.returnType?.type === 'TSTypeAnnotation' ? method.returnType.typeAnnotation : null;
		const isVoid = givesNothing(method);
		const replacement = new Replacement(
			this.project.names,
			from,
			from.gives as B.FunctionExpression,
			{
				of: () => ({ name, as: 'method', isVoid }),
				params: method.params,
				returns,
			},
			at,
		);
		const isAsync = (from.gives as B.FunctionExpression).async;
		const made = replacement.write();
		const original = {
			...method,
			type: 'ClassMethod',
			kind: 'method',
			key: id(name),
			computed: false,
			override: false,
			decorators: null,
			accessibility: replacement.callsOthers ? 'public' : 'private',
		} as unknown as B.ClassMethod;
		const { body } = c.node.body;
		body.splice(body.indexOf(m) + 1, 0, original);
		// The member keeps its place, and the decorators above this one see the new function.
		Object.assign(m, { params: made.params, body: made.body, async: isAsync });
		if (method.kind !== 'set') method.returnType = made.returnType;
	}

	/** `(initialValue) => newValue` of a field. */
	private field(c: ClassPlace, m: B.ClassProperty, from: Specialised, at: B.Decorator): void {
		const f = from.gives as B.FunctionExpression;
		if (f.type !== 'FunctionExpression' && usesThis(f.body))
			throw new NoForm(at, 'it gives back an arrow function that uses this: use function');
		m.value = initialValue(this.project, c, m, f);
	}

	/** `context.addInitializer(f)`: it runs before the fields of an object get their values. */
	private initializer(c: ClassPlace, m: Decorated, f: B.Function, at: B.Decorator): Member[] {
		const name = keyName(m) ?? '';
		const statements =
			f.body.type === 'BlockStatement' ? f.body.body : [run(f.body as B.Expression)];
		// `this.greet = this.greet.bind(this)`: a method called through an object always has it.
		const left = statements.filter((s) => !isBinding(s, name));
		if (!left.length) return [];
		if (f.type === 'ArrowFunctionExpression' && usesThis(block(left)))
			throw new NoForm(at, 'its initializer is an arrow function that uses this: use function');
		if (m.static) return [{ type: 'StaticBlock', body: left } as B.StaticBlock];
		const start = this.project.names.fresh(`${name}Prepare`);
		c.node.body.body.push({
			type: 'ClassMethod',
			kind: 'method',
			key: id(start),
			params: [],
			body: block([
				...left,
				{
					type: 'ReturnStatement',
					argument: { type: 'BooleanLiteral', value: true },
				} as B.ReturnStatement,
			]),
			accessibility: 'private',
			computed: false,
			returnType: { type: 'TSTypeAnnotation', typeAnnotation: { type: 'TSBooleanKeyword' } },
		} as unknown as B.ClassMethod);
		return [
			{
				type: 'ClassProperty',
				key: id(this.project.names.fresh(`${name}Prepared`)),
				value: call(member(self(), start)),
				accessibility: 'private',
				computed: false,
				typeAnnotation: { type: 'TSTypeAnnotation', typeAnnotation: { type: 'TSBooleanKeyword' } },
			} as unknown as B.ClassProperty,
		];
	}
}

/** `this.greet = this.greet.bind(this)`, however the name is written. */
function isBinding(s: B.Statement, name: string): boolean {
	const e = s.type === 'ExpressionStatement' ? s.expression : null;
	if (e?.type !== 'AssignmentExpression' || e.right.type !== 'CallExpression') return false;
	const { callee } = e.right;
	const isIt = (n: B.Node): boolean => {
		if (n.type === 'TSAsExpression') return isIt(n.expression);
		if (n.type !== 'MemberExpression') return false;
		const { property } = n;
		return (
			(property.type === 'StringLiteral' && property.value === name) ||
			(property.type === 'Identifier' && !n.computed && property.name === name)
		);
	};
	return (
		callee.type === 'MemberExpression' &&
		callee.property.type === 'Identifier' &&
		callee.property.name === 'bind' &&
		isIt(e.left) &&
		isIt(callee.object)
	);
}
