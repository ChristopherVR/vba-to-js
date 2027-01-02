// Classes that a function makes anew with its variables each time it runs:
//
//   function define(name) { class Model { label() { return name; } static of() { ... } } return Model; }
//
// The class itself is one of the file, and its objects get the variables (captured-class.ts). What
// the function gives is an object that stands for the class, as class-objects.ts has them:
//
//   const ModelMade = { name: 'Model', make: () => new Model(name), is: (x) => ..., of() { ... } };
//
// A variable that changes is kept in an object, `const total = { value: 0 }`, that all share.
import type * as B from '@babel/types';
import { free, takeAlong } from './captured-class';
import type { ClassOrigin } from './class-origin';
import { field, named, newOf, standInNames, type StandInNames } from './class-statics';
import { declared, type HandFile, type Project } from './files';
import { addMaker, isMaker, madeBy, supers } from './made-makers';
import { isMember } from './methods';
import { isClassName, ofParameters } from './named-expressions';
import {
	bindsThis,
	block,
	call,
	find,
	giveBack,
	id,
	keyName,
	member,
	rewrite,
	run,
	store,
	typed,
	variable,
} from './rewrite';
import { Bindings, type Binding } from './steps/bindings';
import { arrow, keyword } from './support-call';

const isClass = (n: B.Node): n is B.Class => /^Class(?:Declaration|Expression)$/.test(n.type);

const isStatic = (m: B.Node): boolean => !!(m as B.ClassMethod).static;

export function madeClasses(project: Project): boolean {
	let isUsed = false;
	for (const file of project.files)
		for (let budget = 1000; budget > 0 && new MadeClasses(project, file).next(); budget--)
			isUsed = true;
	return isUsed;
}

type Local = Binding & { node: B.ClassDeclaration };

class MadeClasses {
	private readonly bindings: Bindings;
	private readonly names: StandInNames;
	/** What each node stands in. */
	private readonly parents = new Map<B.Node, B.Node>();

	constructor(
		private readonly project: Project,
		private readonly file: HandFile,
	) {
		this.bindings = new Bindings(file.program);
		this.names = standInNames(project);
		rewrite(file.program, (n, parent) => {
			if (parent) this.parents.set(n, parent);
		});
	}

	/** Moves one class to the top level; false when there is none to move. */
	next(): boolean {
		for (const b of this.bindings.all()) {
			if (b.node.type !== 'ClassDeclaration') continue;
			if (this.move(b as Local)) return true;
		}
		return false;
	}

	private move(b: Local): boolean {
		const { node: c } = b;
		const top = this.file.program.body.find((s) => this.holds(s, c));
		const list = this.parents.get(c) as { body?: unknown } | undefined;
		if (!top || declared(top) === c || !Array.isArray(list?.body)) return false;
		const names = free(c, top);
		const below = this.below(b);
		const isAbove = !!below?.some((x) => free(x, top).some((name) => name !== b.name));
		if (!below || (!names.length && !isAbove) || !this.isPlain(c)) return false;
		if (b.uses.some((u) => u.write)) return false;
		const captured = this.captured(c, names);
		const changing = captured?.filter((x) => x.uses.some((u) => u.write));
		if (!changing?.every((x) => this.canShare(x))) return false;
		const isShown =
			!!madeBy(this.project, c).length || b.uses.some((u) => this.isShown(u.id, u.parent, c));
		if (!changing.length && !isShown && !below.length) return false;
		if (isShown && !this.ownStatics(b)) return false;
		const kept = captured?.map((x) => (changing.includes(x) ? this.share(x) : x.name)) ?? [];
		addMaker(this.project, c);
		const { body } = list as { body: B.Statement[] };
		const at = body.indexOf(c);
		const name = b.name;
		const own = isShown ? this.project.names.fresh(`${name}Made`) : null;
		if (own) body.splice(at, 1, this.standIn(b, own));
		else body.splice(at, 1);
		// (Its methods make other objects through the stand-in.)
		if (
			own &&
			find(c.body, (n): n is B.Identifier => n.type === 'Identifier' && n.name === own).length
		)
			kept.push(own);
		const made = find(top, (n): n is B.NewExpression => n.type === 'NewExpression').filter(
			(n) => n.callee.type === 'Identifier' && n.callee.name === name,
		);
		takeAlong(this.project, c, [...made, ...supers(this.project, c, below)], top, kept);
		const home = this.file.program.body;
		home.splice(home.indexOf(top), 0, c);
		this.project.note(
			this.file,
			c,
			'VBA has no local classes: this one is declared by the module, and its objects get the variables it uses',
		);
		return true;
	}

	/** The classes that extend one; null where one of them has no name. */
	private below({ uses }: Local): B.ClassDeclaration[] | null {
		const all = uses.flatMap(({ id: n, parent: p }) =>
			isClass(p) && p.superClass === n ? [p] : [],
		);
		return all.every((x): x is B.ClassDeclaration => x.type === 'ClassDeclaration') ? all : null;
	}

	/** Whether the static members that the program asks the class for are its own. */
	private ownStatics({ node: c, uses }: Local): boolean {
		if (!madeBy(this.project, c).length) return true;
		const own = new Set(c.body.body.filter(isStatic).map((m) => keyName(m)));
		return uses.every(
			({ id: n, parent: p }) =>
				!isMember(p) ||
				p.object !== n ||
				p.property.type !== 'Identifier' ||
				own.has(p.property.name) ||
				p.property.name === 'name',
		);
	}

	private holds(s: B.Node, n: B.Node): boolean {
		for (let at: B.Node | undefined = n; at; at = this.parents.get(at)) if (at === s) return true;
		return false;
	}

	/** Whether a class has only what the object that stands for it can have. */
	private isPlain(c: B.ClassDeclaration): boolean {
		const top = new Set(this.project.classes().map((x) => x.name));
		if (c.decorators?.length || !isClassName(c.superClass, top)) return false;
		if (ofParameters(this.file.program).has(c)) return false;
		return c.body.body.every((m) => {
			if (m.type === 'StaticBlock') return false;
			if (m.type === 'ClassMethod' && m.kind === 'constructor') return true;
			if (!isStatic(m)) return true;
			if (m.type !== 'ClassMethod' && m.type !== 'ClassProperty') return false;
			const isOwn = !m.computed && keyName(m) !== null && keyName(m) !== 'name';
			return isOwn && !find(m, (x): x is B.Node => x.type === 'Super').length;
		});
	}

	private captured(c: B.Node, names: readonly string[]): Binding[] | null {
		const inside = new Set<B.Node>(find(c, (_): _ is B.Node => true));
		const out = [...this.bindings.all()].filter(
			(x) => names.includes(x.name) && x.uses.some((u) => inside.has(u.id)),
		);
		return out.some((x) => inside.has(x.node)) ? null : out;
	}

	/** Whether a variable that changes can be kept in an object. */
	private canShare(x: Binding): boolean {
		if (x.header || x.kind === 'function' || x.kind === 'class') return false;
		if (x.node.type === 'VariableDeclarator')
			return x.node.id.type === 'Identifier' && !x.node.id.typeAnnotation;
		return x.kind === 'parameter' && x.node.type === 'Identifier' && !!x.fn;
	}

	/** Puts a variable in an object; gives the name of that. */
	private share(x: Binding): string {
		const box = this.project.names.fresh(`${x.name}Kept`);
		const uses = new Set<B.Node>(x.uses.map((u) => u.id));
		rewrite(this.file.program, (n, parent) => {
			if (!uses.has(n)) return undefined;
			if (parent?.type === 'ObjectProperty') parent.shorthand = false;
			return { ...member(id(box), 'value'), loc: n.loc ?? null } as B.MemberExpression;
		});
		const kept = (value: B.Expression): B.ObjectExpression =>
			({ type: 'ObjectExpression', properties: [field('value', value)] }) as B.ObjectExpression;
		if (x.node.type === 'VariableDeclarator') {
			const { init } = x.node;
			x.node.id = id(box);
			x.node.init = kept(init ?? id('undefined'));
			return box;
		}
		const f = x.fn as B.Function;
		if (f.body.type !== 'BlockStatement') f.body = block([giveBack(f.body)]);
		f.body.body.unshift(variable('const', box, kept(id(x.name))));
		return box;
	}

	/** Whether a use needs more than the name of the class. */
	private isShown(n: B.Node, parent: B.Node, c: B.ClassDeclaration): boolean {
		if (parent.type.startsWith('TS') || (isClass(parent) && parent.superClass === n)) return false;
		// (The objects that an object of the class makes get the variables from the stand-in.)
		if (this.isInClass(n, c)) return true;
		return !(parent.type === 'NewExpression' && parent.callee === n);
	}

	/** Whether a place is in this class, or in another one that the function of it has. */
	private isInClass(n: B.Node, c: B.Node): boolean {
		const around = new Set<B.Node>();
		for (let at = this.parents.get(c); at; at = this.parents.get(at)) around.add(at);
		for (let at: B.Node | undefined = n; at && !around.has(at); at = this.parents.get(at))
			if (at.type === 'ClassBody') return true;
		return false;
	}

	/** The object that stands for the class; every other use of its name is one of that. */
	private standIn(b: Local, own: string): B.Statement {
		const { node: c, name } = b;
		const uses = new Map(b.uses.map((u) => [u.id as B.Node, u.parent]));
		rewrite(this.file.program, (n, parent) => {
			if (!uses.has(n) || parent?.type.startsWith('TS')) return undefined;
			if (parent && isClass(parent) && parent.superClass === n) return undefined;
			if (parent?.type === 'ObjectProperty') parent.shorthand = false;
			if (parent?.type === 'NewExpression' && parent.callee === n)
				return member(id(own), this.names.make);
			if (parent?.type === 'BinaryExpression' && parent.operator === 'instanceof')
				return member(id(own), this.names.is);
			return { ...id(own), loc: n.loc ?? null } as B.Identifier;
		});
		rewrite(this.file.program, (n) => {
			const on = (e: B.Node, name: string): boolean =>
				isMember(e) && e.object.type === 'Identifier' && e.object.name === own
					? (e.property as B.Identifier).name === name
					: false;
			if (n.type === 'NewExpression' && on(n.callee, this.names.make))
				return { ...call(n.callee as B.Expression, n.arguments), loc: n.loc ?? null };
			if (
				n.type === 'BinaryExpression' &&
				n.operator === 'instanceof' &&
				on(n.right, this.names.is)
			)
				return { ...call(n.right, [n.left as B.Expression]), loc: n.loc ?? null };
			return undefined;
		});
		const statics = c.body.body.filter(isStatic);
		c.body.body = c.body.body.filter((m) => !isStatic(m));
		const params = named(
			c.body.body.find(isMaker)?.params ?? [],
			(t) => t ?? keyword('Any'),
			this.project,
		);
		const x = (): B.Identifier =>
			({ ...id('x'), typeAnnotation: typed(keyword('Any')) }) as B.Identifier;
		// Each run of the function has a class of its own, which its objects know.
		const from = this.project.names.fresh('madeBy');
		c.body.body.unshift({
			...{ type: 'ClassProperty', key: id(from), value: null, static: false, computed: false },
			...{ typeAnnotation: typed(keyword('Any')), unlisted: true },
		} as unknown as B.ClassProperty);
		const knows = [[from, own] as const, ...madeBy(this.project, c)];
		(c.body as ClassOrigin).madeBy = knows;
		const text = (c.body as ClassOrigin).named ?? name;
		const made = variable('const', own, {
			type: 'ObjectExpression',
			properties: [
				field('name', { type: 'StringLiteral', value: text } as B.StringLiteral),
				field(
					this.names.make,
					arrow(
						params,
						block([
							variable('const', 'made', newOf(name, params)),
							...knows.map(([f, by]) => run(store(member(id('made'), f), id(by)))),
							giveBack(id('made')),
						]),
					),
				),
				field(
					this.names.is,
					arrow([x()], {
						type: 'LogicalExpression',
						operator: '&&',
						left: {
							...{ type: 'BinaryExpression', operator: 'instanceof' },
							...{ left: id('x'), right: id(name) },
						},
						right: {
							...{ type: 'BinaryExpression', operator: '===' },
							...{ left: member(id('x'), from), right: id(own) },
						},
					} as unknown as B.Expression),
				),
				...statics.map((m) => ofStandIn(m as B.ClassMethod | B.ClassProperty, own)),
			],
		} as B.ObjectExpression);
		return made;
	}
}

/** A static member as one of the object that stands for the class. */
function ofStandIn(m: B.ClassMethod | B.ClassProperty, own: string): B.ObjectMember {
	rewrite(m, (n) => {
		if (bindsThis(n)) return false;
		return n.type === 'ThisExpression' ? Object.assign(id(own), { loc: n.loc }) : undefined;
	});
	const key = keyName(m) ?? '';
	if (m.type === 'ClassProperty') return field(key, m.value ?? id('undefined'));
	return { ...m, type: 'ObjectMethod', key: id(key) } as unknown as B.ObjectMethod;
}
