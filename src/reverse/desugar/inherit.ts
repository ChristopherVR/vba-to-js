// `class B extends A`: VBA classes have no inheritance, so B gets the members of A it does not
// replace. A member it does replace, and calls through `super`, is there under another name, and so
// is the constructor of A. What is declared as an A may hold a B, so it is declared As Object
// (`ProgramInfo.isBase`), and `x instanceof A` asks for each class that extends A.
import type * as B from '@babel/types';
import type { ClassPlace, HandFile, Project } from './files';
import { declared } from './files';
import { block, copyOf, find, id, keyName, member, rewrite, run, self, store } from './rewrite';

type Member = B.ClassBody['body'][number];

const isConstructor = (m: Member): boolean => m.type === 'ClassMethod' && m.kind === 'constructor';

const constructorOf = (members: readonly Member[]): B.ClassMethod | undefined =>
	members.find((m): m is B.ClassMethod => isConstructor(m));

const isMethod = (m: Member): m is B.ClassMethod => m.type === 'ClassMethod';

const isField = (m: Member): m is B.ClassProperty => m.type === 'ClassProperty';

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** What tells two members apart: an accessor is not the other one of its name. */
const slot = (m: Member): string => {
	const kind = m.type === 'ClassMethod' && (m.kind === 'get' || m.kind === 'set') ? m.kind : '';
	return `${kind} ${(keyName(m) ?? '').toLowerCase()}`;
};

export class Inheritance {
	private readonly byName: ReadonlyMap<string, ClassPlace>;
	private readonly done = new Set<ClassPlace>();

	constructor(
		private readonly project: Project,
		classes: readonly ClassPlace[],
	) {
		this.byName = new Map(classes.map((c) => [c.name, c]));
	}

	/** Gives every class what it inherits. A class whose base is none of the project's stays. */
	flatten(): void {
		for (const c of this.byName.values()) this.class(c, 0);
	}

	private baseOf({ node }: ClassPlace): ClassPlace | undefined {
		const base = node.superClass;
		return base?.type === 'Identifier' ? this.byName.get(base.name) : undefined;
	}

	private class(c: ClassPlace, depth: number): void {
		if (this.done.has(c)) return;
		this.done.add(c);
		const base = this.baseOf(c);
		if (!base || base === c || depth > 100) return;
		this.class(base, depth + 1);
		this.project.note(
			c.file,
			c.node.superClass as B.Node,
			`VBA classes have no inheritance: ${c.name} is written with the members of ${base.name}, and a variable declared as ${base.name} is an Object`,
		);
		const own = c.node.body.body;
		const replaced = new Set(own.map(slot));
		const inherited = base.node.body.body.filter((m) => !isAbstract(m)).map((m) => copyOf(m));
		const kept: Member[] = [];
		const renamed = new Map<string, string>();
		for (const m of inherited) {
			if (isConstructor(m)) continue;
			const key = keyName(m);
			if (!replaced.has(slot(m))) kept.push(m);
			else if (key !== null && isMethod(m) && this.usesSuper(own, key)) {
				const name = renamed.get(key) ?? this.project.names.fresh(base.name + capital(key));
				renamed.set(key, name);
				kept.push({ ...m, key: id(name), accessibility: 'private' });
			} else if (isField(m) && m.value) this.initial(own, m, m.value);
		}
		this.constructors(c, base, constructorOf(inherited), kept);
		for (const m of own) this.superUses(m, renamed);
		// What a member of the base needs of its file is imported where the member now is too.
		this.needs(base.file, c.file, kept);
		c.node.body.body = [...kept.filter((m) => m.type === 'ClassProperty'), ...own];
		c.node.body.body.push(...kept.filter((m) => m.type !== 'ClassProperty'));
		c.node.superClass = null;
		c.node.implements = [...(base.node.implements ?? []), ...(c.node.implements ?? [])];
	}

	/** A field declared again without a value keeps the one the base gives it. */
	private initial(own: Member[], m: Member, value: B.Expression): void {
		const again = own.find((o) => o.type === 'ClassProperty' && slot(o) === slot(m));
		if (again?.type === 'ClassProperty' && !again.value && again.declare) again.value = value;
	}

	private usesSuper(own: readonly Member[], key: string): boolean {
		return own.some(
			(m) =>
				find(m, (n): n is B.MemberExpression => isSuperMember(n) && keyOf(n) === key).length > 0,
		);
	}

	/**
	 * The constructor of the base: that of the class when it has none, else a method that `super(...)`
	 * calls.
	 */
	private constructors(
		c: ClassPlace,
		base: ClassPlace,
		inherited: B.ClassMethod | undefined,
		kept: Member[],
	): void {
		const own = constructorOf(c.node.body.body);
		if (!own) {
			if (inherited) c.node.body.body.push(inherited);
			return;
		}
		let name: string | null = null;
		if (inherited) {
			name = this.project.names.fresh(`${base.name}Constructor`);
			const { fields, first } = parameterFields(inherited);
			kept.push(...fields, {
				...inherited,
				kind: 'method',
				key: id(name),
				accessibility: 'private',
				body: { ...inherited.body, body: [...first, ...inherited.body.body] },
				returnType: undefined,
			} as unknown as B.ClassMethod);
		}
		own.body.body = own.body.body.flatMap((s) => {
			if (s.type !== 'ExpressionStatement' || s.expression.type !== 'CallExpression') return [s];
			if (s.expression.callee.type !== 'Super') return [s];
			if (!name) return [];
			s.expression.callee = member(self(), name);
			return [s];
		});
	}

	/** `super.speak()` is `this.AnimalSpeak()`; one the class does not replace is its own. */
	private superUses(m: Member, renamed: ReadonlyMap<string, string>): void {
		rewrite(m, (n) => {
			if (!isSuperMember(n)) return;
			n.object = self();
			const key = keyOf(n);
			if (key !== undefined && renamed.has(key)) n.property = id(renamed.get(key) as string);
		});
	}

	private needs(from: HandFile, to: HandFile, members: readonly Member[]): void {
		if (from === to) return;
		const used = new Set(
			members
				.flatMap((m) => find(m, (n): n is B.Identifier => n.type === 'Identifier'))
				.map((n) => n.name),
		);
		const own = from.program.body.flatMap((s) => {
			const d = declared(s);
			if (d.type === 'FunctionDeclaration' && d.id) return [d.id.name];
			if (d.type !== 'VariableDeclaration') return [];
			return d.declarations.flatMap((v) => (v.id.type === 'Identifier' ? [v.id.name] : []));
		});
		const names = own.filter((name) => used.has(name));
		if (names.length) this.project.share(from, to, names);
		for (const s of from.program.body) {
			if (s.type !== 'ImportDeclaration') continue;
			const known = new Set(
				to.program.body.flatMap((x) =>
					x.type === 'ImportDeclaration' ? x.specifiers.map((y) => y.local.name) : [],
				),
			);
			const specifiers = s.specifiers.filter(
				(x) => used.has(x.local.name) && !known.has(x.local.name),
			);
			if (specifiers.length) to.program.body.unshift({ ...copyOf(s), specifiers });
		}
	}
}

const isSuperMember = (n: B.Node): n is B.MemberExpression =>
	n.type === 'MemberExpression' && n.object.type === 'Super';

const keyOf = (n: B.MemberExpression): string | undefined =>
	!n.computed && n.property.type === 'Identifier' ? n.property.name : undefined;

/** `abstract speak(): string`, and an overload, which say nothing of their own. */
export const isAbstract = (m: Member): boolean =>
	m.type === 'TSDeclareMethod' || (m.type === 'ClassProperty' && !!m.abstract);

/** `constructor(private name: string)`: the field, and what gives it its value. */
function parameterFields(m: B.ClassMethod): { fields: Member[]; first: B.Statement[] } {
	const fields: Member[] = [];
	const first: B.Statement[] = [];
	m.params = m.params.map((p) => {
		if (p.type !== 'TSParameterProperty') return p;
		const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
		if (own.type !== 'Identifier') return p;
		fields.push({
			type: 'ClassProperty',
			key: id(own.name),
			accessibility: p.accessibility ?? 'public',
			typeAnnotation: own.typeAnnotation,
			value: null,
			computed: false,
		} as unknown as B.ClassProperty);
		first.push(run(store(member(self(), own.name), id(own.name))));
		return p.parameter;
	});
	return { fields, first };
}

/** Methods without a body: one the classes that extend this one give is empty, others go. */
export function dropDeclarations({ node }: ClassPlace): void {
	const bodies = new Set(node.body.body.filter((m) => !isAbstract(m)).map(slot));
	node.body.body = node.body.body.flatMap((m): Member[] => {
		if (m.type !== 'TSDeclareMethod') return [m];
		if (!m.abstract || bodies.has(slot(m))) return [];
		return [
			{ ...m, type: 'ClassMethod', abstract: false, body: block([]) } as unknown as B.ClassMethod,
		];
	});
}

/** Each class that others extend, by lower-case name, with all that extend it. */
export type Bases = ReadonlyMap<string, readonly string[]>;

export function basesOf(classes: readonly ClassPlace[]): Bases {
	const out = new Map<string, string[]>();
	const names = new Map(classes.map((c) => [c.name, c]));
	for (const c of classes) {
		const seen = new Set([c.name]);
		for (let at: ClassPlace | undefined = c; at;) {
			const base: B.Node | null | undefined = at.node.superClass;
			at = base?.type === 'Identifier' ? names.get(base.name) : undefined;
			if (!at || seen.has(at.name)) break;
			seen.add(at.name);
			out.set(at.name.toLowerCase(), [...(out.get(at.name.toLowerCase()) ?? []), c.name]);
		}
	}
	return out;
}
