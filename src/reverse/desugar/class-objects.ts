// A class used as a value: `register('pen', Pen)`, `new kinds[name](...)`, `find(Circle)` with
// `x instanceof type` inside. VBA has classes only by name, so the class gets an object that makes
// and tests instances:
//
//   const PenClass = { name: 'Pen', make: (n: number) => new Pen(n), is: (x: any) => x instanceof Pen };
//
// `new kind(n)` is `kind.make(n)` then, `x instanceof kind` is `kind.is(x)`, and a type such as
// `new (n: number) => Shape` says what the object has.
import type * as B from '@babel/types';
import { ANY, annotationOf, valueType } from './annotations';
import { isNamed } from './class-values';
import { declared, type HandFile, type Project } from './files';
import { plain } from '../array-changes';
import { NameIndex } from './name-index';
import { call, copyOf, find, id, member, rewrite, typed, variable, type Made } from './rewrite';
import { arrow, keyword, typeRef } from './support-call';
import { substituted } from './type-parameters';

const ERROR = /^(?:Eval|Range|Reference|Syntax|Type|URI)?Error$/;

const nameOfType = (t: B.Node): string | null =>
	t.type === 'TSTypeReference' && t.typeName.type === 'Identifier' ? t.typeName.name : null;

/** `Reflect.construct(Point, [1, 2])` and `Error.captureStackTrace(this, Failure)`. */
function isReflective(n: B.Node): boolean {
	if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return false;
	const { object, property: p } = n.callee;
	if (object.type !== 'Identifier' || p.type !== 'Identifier') return false;
	return object.name === 'Reflect' || p.name === 'captureStackTrace';
}

interface Owner {
	readonly file: HandFile;
	readonly node: B.ClassDeclaration;
}

export function classObjects(project: Project): void {
	const objects = new ClassObjects(project);
	if (objects.make()) objects.use();
}

class ClassObjects {
	private readonly index: NameIndex;
	private readonly classes = new Map<string, Owner>();
	/** The object of each class that is a value somewhere. */
	private readonly made = new Map<string, string>();
	private readonly added: {
		home: HandFile;
		after: B.Node | null;
		statement: B.Statement;
	}[] = [];

	constructor(private readonly project: Project) {
		this.index = new NameIndex(project);
		for (const { file, node, name } of project.classes()) this.classes.set(name, { file, node });
	}

	/** Puts the object of a class in the place of its name; false when no class is a value. */
	make(): boolean {
		const shared: (() => void)[] = [];
		for (const user of this.project.files) {
			const needed = new Map<HandFile, Set<string>>();
			rewrite(user.program, (n, parent, key) => {
				if (/^(?:Decorator|TSEnumDeclaration)$/.test(n.type) || isReflective(n)) return false;
				// `new (Shape as any)()` names the class.
				if (n.type === 'NewExpression' && this.isClass(plain(n.callee)))
					n.callee = plain(n.callee) as B.Expression;
				if (n.type !== 'Identifier' || !parent || !this.isValue(n, parent, key)) return undefined;
				const home = this.classes.get(n.name)?.file ?? user;
				const name = this.objectOf(n.name, home);
				needed.set(home, (needed.get(home) ?? new Set()).add(name));
				// `{ Pen }`
				if (parent.type === 'ObjectProperty') parent.shorthand = false;
				return { ...id(name), loc: n.loc ?? null } as B.Identifier;
			});
			shared.push(() => {
				for (const [home, names] of needed) this.project.share(home, user, [...names]);
			});
		}
		this.declare();
		for (const share of shared) share();
		return this.made.size > 0;
	}

	/** `new kind(...)`, `x instanceof kind` and the types of such values. */
	use(): void {
		const index = new NameIndex(this.project);
		const isHeld = (e: B.Node): boolean => {
			if (e.type === 'TSNonNullExpression' || e.type === 'TSAsExpression')
				return isHeld(e.expression);
			if (e.type === 'ParenthesizedExpression') return isHeld(e.expression);
			if (e.type === 'CallExpression') return true;
			if (e.type === 'MemberExpression') {
				const { object, property, computed } = e;
				if (!computed && property.type === 'Identifier' && property.name === 'constructor')
					return false;
				const of = object.type === 'Identifier' ? index.binding(object) : null;
				// (`lib.Shape` of a file, and `Intl.Collator`, are names.)
				return object.type !== 'Identifier' || (!!of && of.kind !== 'import');
			}
			const b = e.type === 'Identifier' ? index.binding(e) : null;
			return b?.kind === 'parameter' || b?.node.type === 'VariableDeclarator';
		};
		for (const { program } of this.project.files)
			rewrite(program, (n) => {
				if (n.type === 'NewExpression' && isHeld(n.callee))
					return this.at(n, call(member(n.callee as B.Expression, 'make'), n.arguments));
				if (n.type === 'BinaryExpression' && n.operator === 'instanceof' && isHeld(n.right))
					return this.at(n, call(member(n.right, 'is'), [n.left as B.Expression]));
				if (n.type === 'TSConstructorType') return objectType(n);
				if (n.type === 'TSInterfaceDeclaration') inInterface(n);
				if (n.type === 'TSTypeReference' && /^(?:Instance|Constructor)/.test(nameOfType(n) ?? ''))
					return false;
				if (n.type === 'TSTypeQuery' && n.exprName.type === 'Identifier') {
					const own = this.made.has(n.exprName.name) && this.classes.get(n.exprName.name);
					if (own) return objectType(this.signature(n.exprName.name, own));
				}
				return undefined;
			});
	}

	private at<T extends B.Node>(old: B.Node, made: T): T {
		return Object.assign(made, { loc: old.loc ?? null });
	}

	private isClass(e: B.Node): e is B.Identifier {
		return e.type === 'Identifier' && this.classes.has(e.name);
	}

	private isValue(n: B.Identifier, parent: B.Node, key: string): boolean {
		const own = this.classes.get(n.name);
		if (!own && !ERROR.test(n.name)) return false;
		if (isNamed(parent, key) || key === 'object') return false;
		if (!own) return this.index.isGlobal(n, n.name) && !/^(?:callee|id|label)$/.test(key);
		const b = this.index.binding(n);
		return b === null || b.node === own.node;
	}

	private objectOf(name: string, home: HandFile): string {
		// (An error class has an object in each file that asks for one.)
		const key = this.classes.has(name) ? name : `${name} ${home.fileName}`;
		const known = this.made.get(key);
		if (known) return known;
		const made = this.project.names.fresh(`${name}Class`);
		this.made.set(key, made);
		const own = this.classes.get(name);
		const params = own ? this.parameters(own, 0) : [optional('message', keyword('String'))];
		const text = { type: 'StringLiteral', value: name } as B.StringLiteral;
		const x = { ...id('x'), typeAnnotation: typed(ANY) } as B.Identifier;
		const make = arrow(params, { ...newOf(name, params) });
		if (own) make.returnType = typed(typeRef(name));
		const test = {
			type: 'BinaryExpression',
			operator: 'instanceof',
			left: id('x'),
			right: id(name),
		};
		const fields = [
			field('name', text),
			...(own?.node.abstract ? [] : [field('make', make)]),
			field('is', arrow([x], test as B.BinaryExpression)),
		];
		const value = { type: 'ObjectExpression', properties: fields } as B.ObjectExpression;
		if (own)
			for (const n of find(value, (_): _ is B.Node => true)) (n as Made).from ??= own.node.id?.loc;
		this.added.push({ home, after: own?.node ?? null, statement: variable('const', made, value) });
		return made;
	}

	/** Declares the objects, each after its class. */
	private declare(): void {
		for (const { home, after, statement } of this.added.reverse()) {
			const { body } = home.program;
			const imports = body.filter((s) => s.type === 'ImportDeclaration');
			const at = after
				? body.findIndex((s) => declared(s) === after)
				: body.indexOf(imports.at(-1) as B.Statement);
			body.splice(at + 1, 0, statement);
		}
	}

	/** What a constructor takes, as parameters without defaults; that of the base without one. */
	private parameters({ node }: Owner, depth: number): B.Identifier[] {
		const own = node.body.body.find(
			(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
		);
		const generic = new Set(
			(node.typeParameters?.type === 'TSTypeParameterDeclaration'
				? node.typeParameters.params
				: []
			).map((p) => (typeof p.name === 'string' ? p.name : (p.name as B.Identifier).name)),
		);
		const open = (t: B.TSType | null): B.TSType =>
			t ? substituted(t, (r) => (generic.has(nameOfType(r) ?? '') ? ANY : undefined)) : ANY;
		if (own)
			return own.params.map((given, i): B.Identifier => {
				const p = given.type === 'TSParameterProperty' ? given.parameter : given;
				if (p.type === 'AssignmentPattern') {
					const t = annotationOf(p.left) ?? valueType(p.right, this.project);
					return optional(nameOf(p.left, i), open(t));
				}
				if (p.type === 'RestElement') {
					const rest = { type: 'RestElement', argument: id(nameOf(p.argument, i)) };
					const t = open(annotationOf(p) ?? annotationOf(p.argument));
					return { ...rest, typeAnnotation: typed(t) } as unknown as B.Identifier;
				}
				const t = typed(open(annotationOf(p)));
				const isOptional = p.type === 'Identifier' && !!p.optional;
				return { ...id(nameOf(p, i)), typeAnnotation: t, optional: isOptional } as B.Identifier;
			});
		const base = node.superClass?.type === 'Identifier' ? node.superClass.name : null;
		const next = base === null ? undefined : this.classes.get(base);
		if (next && depth < 50) return this.parameters(next, depth + 1);
		return base !== null && ERROR.test(base) ? [optional('message', keyword('String'))] : [];
	}

	private signature(name: string, own: Owner): B.TSConstructorType {
		return {
			type: 'TSConstructorType',
			parameters: this.parameters(own, 0),
			typeAnnotation: typed(typeRef(name)),
		} as unknown as B.TSConstructorType;
	}
}

const nameOf = (p: B.Node, at: number): string =>
	p.type === 'Identifier' ? p.name : `part${at + 1}`;

const optional = (name: string, t: B.TSType): B.Identifier =>
	({ ...id(name), typeAnnotation: typed(t), optional: true }) as B.Identifier;

const newOf = (name: string, params: readonly B.Node[]): B.NewExpression =>
	({
		type: 'NewExpression',
		callee: id(name),
		arguments: params.map((p) =>
			p.type === 'RestElement'
				? { type: 'SpreadElement', argument: id((p.argument as B.Identifier).name) }
				: id((p as B.Identifier).name),
		),
	}) as unknown as B.NewExpression;

const field = (key: string, value: B.Expression): B.ObjectProperty =>
	({
		type: 'ObjectProperty',
		key: id(key),
		value,
		computed: false,
		shorthand: false,
	}) as B.ObjectProperty;

const property = (key: string, t: B.TSType): B.TSPropertySignature =>
	({
		type: 'TSPropertySignature',
		key: id(key),
		computed: false,
		typeAnnotation: typed(t),
	}) as unknown as B.TSPropertySignature;

/** What the object of a class has, for `new (n: number) => Shape`. */
const membersFor = (
	t: B.TSConstructorType | B.TSConstructSignatureDeclaration,
): B.TSPropertySignature[] => {
	const gives = annotationOf(t) ?? ANY;
	const tested = [{ ...id('x'), typeAnnotation: typed(ANY) } as B.Identifier];
	return [
		property('name', keyword('String')),
		property('make', functionOf(t.parameters, gives)),
		property('is', functionOf(tested, keyword('Boolean'))),
	];
};

const functionOf = (parameters: readonly B.Node[], gives: B.TSType): B.TSFunctionType =>
	({
		type: 'TSFunctionType',
		parameters: parameters.map(copyOf),
		typeAnnotation: typed(copyOf(gives)),
	}) as unknown as B.TSFunctionType;

const objectType = (t: B.TSConstructorType): B.TSTypeLiteral =>
	({ type: 'TSTypeLiteral', members: membersFor(t), loc: t.loc ?? null }) as B.TSTypeLiteral;

/** `interface Type<T> extends Function { new (...args: any[]): T }`. */
function inInterface(d: B.TSInterfaceDeclaration): void {
	const isMade = (m: B.Node): m is B.TSConstructSignatureDeclaration =>
		m.type === 'TSConstructSignatureDeclaration';
	if (!d.body.body.some(isMade)) return;
	d.body.body = d.body.body.flatMap((m): B.TSTypeElement[] => (isMade(m) ? membersFor(m) : [m]));
	d.extends = (d.extends ?? []).filter(
		(x) => x.expression.type !== 'Identifier' || x.expression.name !== 'Function',
	);
}
