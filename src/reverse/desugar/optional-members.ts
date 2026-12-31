// `interface Log { write(s: string): void; lines?: string[]; close?(): void }`: a class or an object
// may leave out `lines` and `close`, and VBA wants every member of what it implements. The class gets
// them: a field that is undefined, and a method that does nothing. `log.close?.()` is a plain call
// then, and `if (log.close)` asks a field `hasClose` that each class sets.
import type * as B from '@babel/types';
import type { Unlisted } from './private-names';
import { plain } from '../array-changes';
import type { ClassPlace, Project } from './files';
import { block, copyOf, find, giveBack, id, keyName, rewrite, typed } from './rewrite';

type Signature = B.TSMethodSignature | B.TSPropertySignature;

const UNDEFINED = (): B.Identifier => id('undefined');

const orUndefined = (t: B.TSType): B.TSType =>
	/^TS(?:Void|Any|Unknown|Undefined)Keyword$/.test(t.type)
		? t
		: ({
				type: 'TSUnionType',
				types: [t, { type: 'TSUndefinedKeyword' }],
			} as B.TSUnionType);

const isUndefined = (n: B.Node): boolean =>
	n.type === 'NullLiteral' || (n.type === 'Identifier' && n.name === 'undefined');

/** Whether a class, its constructor included, has a member of a name. */
function has({ node }: ClassPlace, name: string): boolean {
	return node.body.body.some((m) => {
		if (keyName(m) === name) return true;
		if (m.type !== 'ClassMethod' || m.kind !== 'constructor') return false;
		return m.params.some((p) => {
			const own = p.type === 'TSParameterProperty' ? p.parameter : null;
			const key = own?.type === 'AssignmentPattern' ? own.left : own;
			return key?.type === 'Identifier' && key.name === name;
		});
	});
}

class OptionalMembers {
	private readonly interfaces = new Map<string, B.TSInterfaceDeclaration>();
	/** The optional methods that the program asks for, by the field that says whether one is there. */
	private readonly asked = new Map<string, string>();

	constructor(
		private readonly project: Project,
		private readonly classes: readonly ClassPlace[],
	) {
		for (const { program } of project.files)
			for (const d of find(
				program,
				(n): n is B.TSInterfaceDeclaration => n.type === 'TSInterfaceDeclaration',
			))
				this.interfaces.set(d.id.name, d);
	}

	apply(): void {
		const methods = this.methods();
		if (methods.size)
			for (const { program } of this.project.files) {
				rewrite(program, (n, parent, key) => this.test(n, parent, key, methods));
				for (const n of find(program, (_): _ is B.Node => true)) this.call(n, methods);
			}
		for (const d of this.interfaces.values()) this.declare(d);
		for (const c of this.classes)
			for (const i of c.node.implements ?? [])
				if (i.type === 'TSExpressionWithTypeArguments' && i.expression.type === 'Identifier')
					this.fill(c, i.expression.name, 0);
	}

	/** The optional methods of interfaces, but for a name that is also that of a field. */
	private methods(): Set<string> {
		const out = new Set<string>();
		for (const { body } of this.interfaces.values())
			for (const m of body.body)
				if (m.type === 'TSMethodSignature' && m.optional) out.add(keyName(m) ?? '');
		for (const { program } of this.project.files)
			for (const n of find(program, (x): x is B.TSPropertySignature | B.ClassProperty =>
				/^(?:TSPropertySignature|ClassProperty)$/.test(x.type),
			))
				out.delete(keyName(n) ?? '');
		out.delete('');
		return out;
	}

	private named(n: B.Node, methods: ReadonlySet<string>): string | null {
		const m = plain(n);
		if (m.type !== 'MemberExpression' && m.type !== 'OptionalMemberExpression') return null;
		const name = m.computed ? null : keyName({ key: m.property } as B.Node);
		return name !== null && methods.has(name) ? name : null;
	}

	private field(of: B.Node, name: string): B.Expression {
		const known =
			this.asked.get(name) ??
			this.project.names.fresh(`has${name.charAt(0).toUpperCase()}${name.slice(1)}`);
		this.asked.set(name, known);
		return { ...(plain(of) as B.MemberExpression), property: id(known) };
	}

	/** `if (log.close)`, `typeof log.close === 'function'` and `log.close !== undefined`. */
	private test(
		n: B.Node,
		parent: B.Node | null,
		key: string,
		methods: ReadonlySet<string>,
	): B.Node | undefined {
		if (n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator)) {
			const [l, r] = [plain(n.left), plain(n.right)];
			const asked =
				l.type === 'UnaryExpression' && l.operator === 'typeof' && r.type === 'StringLiteral'
					? { of: l.argument, is: r.value === 'function' }
					: isUndefined(r)
						? { of: l, is: false }
						: null;
			const name = asked && this.named(asked.of, methods);
			if (!asked || !name) return undefined;
			const field = this.field(asked.of, name);
			if (n.operator.startsWith('=') === asked.is) return field;
			return { type: 'UnaryExpression', operator: '!', prefix: true, argument: field } as B.Node;
		}
		const isTest =
			(key === 'test' && /^(?:If|While|DoWhile|For|Conditional)/.test(parent?.type ?? '')) ||
			(parent?.type === 'UnaryExpression' && parent.operator === '!') ||
			(parent?.type === 'LogicalExpression' && parent.operator !== '??' && key === 'left');
		const name = isTest ? this.named(n, methods) : null;
		return name === null ? undefined : this.field(n, name);
	}

	/** `log.close?.()` calls the method that is there in any case. */
	private call(n: B.Node, methods: ReadonlySet<string>): void {
		if (n.type !== 'OptionalCallExpression' || !n.optional || !this.named(n.callee, methods))
			return;
		n.optional = false;
		if (n.callee.type === 'MemberExpression') (n as B.Node).type = 'CallExpression';
	}

	/** What an optional member gives can be undefined, and the fields that are asked. */
	private declare(d: B.TSInterfaceDeclaration): void {
		for (const m of [...d.body.body]) {
			if (m.type !== 'TSMethodSignature' || !m.optional) continue;
			const said = m.typeAnnotation?.typeAnnotation;
			if (said) m.typeAnnotation = typed(orUndefined(said));
			const field = this.asked.get(keyName(m) ?? '');
			if (field)
				d.body.body.push({
					type: 'TSPropertySignature',
					key: id(field),
					computed: false,
					typeAnnotation: typed({ type: 'TSBooleanKeyword' } as B.TSType),
				} as B.TSPropertySignature);
		}
	}

	private fill(c: ClassPlace, name: string, depth: number): void {
		const d = this.interfaces.get(name);
		if (!d || depth > 8) return;
		for (const m of d.body.body)
			if (m.type === 'TSMethodSignature' || m.type === 'TSPropertySignature') this.member(c, m);
		for (const e of d.extends ?? [])
			if (e.expression.type === 'Identifier') this.fill(c, e.expression.name, depth + 1);
	}

	private member(c: ClassPlace, m: Signature): void {
		const name = keyName(m);
		if (name === null || !m.optional) return;
		const isThere = has(c, name);
		const { body } = c.node.body;
		const type = m.typeAnnotation?.typeAnnotation;
		const field = m.type === 'TSMethodSignature' ? this.asked.get(name) : undefined;
		if (field && !has(c, field))
			body.push({
				type: 'ClassProperty',
				key: id(field),
				value: { type: 'BooleanLiteral', value: isThere },
				unlisted: true,
			} as unknown as B.ClassProperty & Unlisted);
		if (isThere) return;
		if (m.type === 'TSPropertySignature')
			body.push({
				type: 'ClassProperty',
				key: id(name),
				value: null,
				optional: true,
				unlisted: true,
				...(type && { typeAnnotation: typed(copyOf(type)) }),
			} as unknown as B.ClassProperty & Unlisted);
		else
			body.push({
				type: 'ClassMethod',
				kind: 'method',
				key: id(name),
				computed: false,
				static: false,
				params: m.parameters.map((p) => copyOf(p)),
				body: block(type?.type === 'TSVoidKeyword' ? [] : [giveBack(UNDEFINED())]),
				...(type && { returnType: typed(copyOf(type)) }),
			} as unknown as B.ClassMethod);
	}
}

/** Gives classes the optional members of their interfaces that they leave out. */
export function optionalMembers(project: Project, classes: readonly ClassPlace[]): void {
	new OptionalMembers(project, classes).apply();
}
