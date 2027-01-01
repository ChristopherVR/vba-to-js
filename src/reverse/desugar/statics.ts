// Static members: VBA's class modules share nothing between objects, so a static field is a public
// variable and a static method a public procedure of the file's own module, `Account_count` for
// `Account.count`. A static block is part of what the module's initialiser runs.
import type * as B from '@babel/types';
import type { ClassPlace, HandFile, Project } from './files';
import { moduleName } from './files';
import { spanOf } from '../source';
import {
	bindsThis,
	block,
	call,
	exported,
	giveBack,
	id,
	keyName,
	rewrite,
	typed,
	variable,
} from './rewrite';

interface Static {
	readonly file: HandFile;
	/** The variable or the function. */
	readonly value?: string;
	readonly get?: string;
	readonly set?: string;
}

type StaticMember = B.ClassProperty | B.ClassMethod | B.StaticBlock;

const isStatic = (m: B.Node): m is StaticMember =>
	m.type === 'StaticBlock' ||
	((m.type === 'ClassProperty' || m.type === 'ClassMethod') && !!m.static && keyName(m) !== null);

export class Statics {
	/** Class -> member -> what stands for it. */
	private readonly of = new Map<string, Map<string, Static>>();
	private readonly bases = new Map<string, string>();
	/** What the static blocks of the class being read do. */
	private readonly starts: B.Statement[] = [];

	constructor(private readonly project: Project) {}

	/** Moves the static members of every class out of it, and rewrites their uses. */
	move(classes: readonly ClassPlace[]): void {
		for (const { node, name } of classes)
			if (node.superClass?.type === 'Identifier') this.bases.set(name, node.superClass.name);
		const extended = new Set(this.bases.values());
		for (const place of classes) {
			if (!extended.has(place.name)) ownConstructor(place);
			this.name(place);
		}
		if (!this.of.size) return;
		const moved = classes.map((place) => ({ place, made: this.take(place) }));
		for (const { place, made } of moved) {
			if (!made.length) continue;
			const { body } = place.file.program;
			const at = body.findIndex((s) => s === place.node || holds(s, place.node));
			body.splice(at + 1, 0, ...made);
		}
		this.again();
	}

	/** `Box.made++` of an accessor. */
	private stepped(
		file: HandFile,
		n: B.UpdateExpression,
		parent: B.Node | null,
		set: B.Identifier,
	): B.Expression {
		if (parent?.type !== 'ExpressionStatement' && parent?.type !== 'ForStatement')
			file.bag.error(
				'subset',
				`${n.operator} of a static accessor has no VBA form as a value: write it as a statement of its own`,
				spanOf(n),
			);
		const next = {
			type: 'BinaryExpression',
			operator: n.operator === '++' ? '+' : '-',
			left: n.argument,
			right: { type: 'NumericLiteral', value: 1 },
		} as B.BinaryExpression;
		return call(set, [next]);
	}

	/** The uses that show once a class has what it inherits: `this.constructor.count`. */
	again(): void {
		if (this.of.size) for (const file of this.project.files) this.uses(file);
	}

	/** `Tile.count = 1` with a `count` of Shape makes a new one in TypeScript, for Tile alone. */
	private inherited(file: HandFile, target: B.Node): void {
		if (target.type !== 'MemberExpression' || target.object.type !== 'Identifier') return;
		const name = target.property.type === 'Identifier' && !target.computed && target.property.name;
		const cls = target.object.name;
		if (!name || !this.member(cls, name) || this.of.get(cls)?.has(name)) return;
		file.bag.error(
			'subset',
			`A store into ${cls}.${name} gives ${cls} a static member of its own, which has no VBA form: declare it in ${cls}, or store into the class that has it`,
			spanOf(target),
		);
	}

	private name({ file, node, name }: ClassPlace): void {
		const own = node.body.body.filter(isStatic);
		if (!own.length) return;
		// A file that holds one class is that class's module: what moves out needs another.
		if (moduleName(file.fileName).toLowerCase() === name.toLowerCase())
			this.project.rename(file, this.project.names.fresh(`${name}Module`));
		const members = new Map<string, Static>();
		this.of.set(name, members);
		for (const m of own) {
			const key = keyName(m);
			if (key === null) continue;
			const kind =
				m.type === 'ClassMethod' && (m.kind === 'get' || m.kind === 'set') ? m.kind : 'value';
			const base = kind === 'value' ? `${name}_${key}` : `${kind}${name}_${key}`;
			members.set(key, { ...members.get(key), file, [kind]: this.project.names.fresh(base) });
		}
	}

	private take({ file, node, name }: ClassPlace): B.Statement[] {
		const members = this.of.get(name);
		if (!members) return [];
		const out: B.Statement[] = [];
		node.body.body = node.body.body.filter((m) => {
			if (!isStatic(m)) return true;
			this.ownThis(m, name);
			const key = keyName(m);
			const names = key === null ? undefined : members.get(key);
			this.project.note(
				file,
				m,
				'A static member belongs to the module, as a VBA class shares nothing between its objects',
			);
			const made =
				m.type === 'ClassProperty'
					? variable(
							m.readonly ? 'const' : 'let',
							names?.value ?? '',
							m.value ?? null,
							m.typeAnnotation?.type === 'TSTypeAnnotation'
								? m.typeAnnotation.typeAnnotation
								: null,
						)
					: m.type === 'StaticBlock'
						? this.started(name, m)
						: ({
								...m,
								type: 'FunctionDeclaration',
								id: id((m.kind === 'method' ? names?.value : names?.[m.kind as 'get']) ?? ''),
							} as unknown as B.FunctionDeclaration);
			out.push(Object.assign(exported(made), { loc: m.loc }));
			return false;
		});
		return [...out, ...this.starts.splice(0)];
	}

	/** `static { ... }` is a function whose call gives a variable of the module its value. */
	private started(name: string, m: B.StaticBlock): B.VariableDeclaration {
		const start = this.project.names.fresh(`${name}_start`);
		const done = { type: 'BooleanLiteral', value: true } as B.BooleanLiteral;
		this.starts.push({
			type: 'FunctionDeclaration',
			id: id(start),
			params: [],
			body: block([...m.body, giveBack(done)]),
			returnType: typed({ type: 'TSBooleanKeyword' } as B.TSType),
		} as unknown as B.FunctionDeclaration);
		return variable('let', this.project.names.fresh(`${name}_started`), call(id(start)));
	}

	/** `this` in a static member is the class. */
	private ownThis(m: StaticMember, name: string): void {
		rewrite(m, (n) => {
			if (n.type === 'ThisExpression') return id(name);
			return bindsThis(n) ? false : undefined;
		});
	}

	private member(cls: string, name: string): Static | undefined {
		for (let c: string | undefined = cls, i = 0; c && i < 100; c = this.bases.get(c), i++) {
			const found = this.of.get(c)?.get(name);
			if (found) return found;
		}
		return undefined;
	}

	private uses(file: HandFile): void {
		const needed = new Map<HandFile, Set<string>>();
		const named = (s: Static, name: string): B.Identifier => {
			const names = needed.get(s.file) ?? new Set();
			needed.set(s.file, names.add(name));
			return id(name);
		};
		const place = (n: B.Node): Static | undefined =>
			n.type === 'MemberExpression' &&
			!n.computed &&
			n.object.type === 'Identifier' &&
			n.property.type === 'Identifier'
				? this.member(n.object.name, n.property.name)
				: undefined;
		rewrite(file.program, (n, parent) => {
			if (n.type === 'UpdateExpression') {
				this.inherited(file, n.argument);
				const s = place(n.argument);
				if (s?.set && s.get) return this.stepped(file, n, parent, named(s, s.set));
			}
			if (n.type === 'AssignmentExpression') {
				this.inherited(file, n.left);
				const s = place(n.left);
				if (!s?.set) return;
				const value =
					n.operator === '='
						? n.right
						: ({
								type: 'BinaryExpression',
								operator: n.operator.slice(0, -1),
								left: { ...n.left },
								right: n.right,
							} as B.BinaryExpression);
				return call(named(s, s.set), [value]);
			}
			const s = place(n);
			if (s?.value) return named(s, s.value);
			return s?.get ? call(named(s, s.get)) : undefined;
		});
		for (const [home, names] of needed) this.project.share(home, file, [...names]);
	}
}

const holds = (s: B.Statement, d: B.Node): boolean =>
	(s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration') &&
	s.declaration === d;

/** `this.constructor`, and `(this.constructor as typeof C)`: the class, when none extends it. */
function ownConstructor({ node, name }: ClassPlace): void {
	const isClass = (n: B.Node): boolean =>
		n.type === 'TSAsExpression'
			? isClass(n.expression)
			: n.type === 'MemberExpression' &&
				!n.computed &&
				n.object.type === 'ThisExpression' &&
				n.property.type === 'Identifier' &&
				n.property.name === 'constructor';
	rewrite(node, (n) => (isClass(n) ? id(name) : undefined));
}
