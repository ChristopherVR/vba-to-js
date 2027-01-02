// Errors as objects. `throw new Error(m)` and `e.message` need only VBA's Err. A program that asks
// more of an error (`class NotFound extends Error`, `e instanceof TypeError`, an error in a variable)
// gets a class for `Error`, and one for each of the library's own that it names. `throw` then keeps
// the object beside Err, and `catch` finds it there (substitutes/thrown.ts).
import type * as B from '@babel/types';
import type { HandFile, Project } from './files';
import type { ClassOrigin } from './class-origin';
import { classOf } from './parts';
import { find, id, isNode, rewrite } from './rewrite';
import { supportName } from './support-call';

const ERRORS: ReadonlySet<string> = new Set([
	...['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError'],
	'AggregateError',
]);

const isNamed = (n: B.Node | null | undefined, name?: string): n is B.Identifier =>
	n?.type === 'Identifier' && (name === undefined || n.name === name);

const isMember = (n: B.Node, object: string, name: string): boolean =>
	n.type === 'MemberExpression' &&
	!n.computed &&
	isNamed(n.object, object) &&
	isNamed(n.property, name);

const reads = (project: Project, name: string): boolean =>
	project.files.some(
		({ program }) =>
			find(
				program,
				(n): n is B.Node =>
					((n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') &&
						isNamed(n.property, name)) ||
					// (`const { cause } = e`, and `new Error(text, { cause: e })`, which gives it.)
					(n.type === 'ObjectProperty' && isNamed(n.key, name)),
			).length > 0,
	);

const CASTS = /^(?:ParenthesizedExpression|TS(?:As|NonNull|Satisfies)Expression|TSTypeAssertion)$/;

/** Whether a caught error is read as a whole: `String(e)` gives its name and message. */
function isTaken(body: B.Node, name: string): boolean {
	let taken = false;
	const visit = (n: B.Node, parent: B.Node | undefined, key: string): void => {
		if (isNamed(n, name)) {
			const isPart = /^(?:key|property|label|id|params)$/.test(key);
			const isPlain =
				/^(?:Optional)?MemberExpression$|^ThrowStatement$/.test(parent?.type ?? '') ||
				(parent?.type === 'BinaryExpression' && parent.operator !== '+') ||
				(parent?.type === 'UnaryExpression' && parent.operator !== '+');
			if (!isPlain && !isPart) taken = true;
			return;
		}
		const inside = CASTS.test(n.type) ? parent : n;
		for (const [k, v] of Object.entries(n)) {
			if (k === 'loc' || /Comments$/.test(k)) continue;
			for (const c of Array.isArray(v) ? v : [v])
				if (isNode(c)) visit(c, inside, CASTS.test(n.type) ? key : k);
		}
	};
	visit(body, undefined, '');
	return taken;
}

/** Whether more of a caught error is read than Err has. */
const asksMore = (body: B.Node, name: string): boolean =>
	isTaken(body, name) ||
	find(body, (n): n is B.Node => {
		if (n.type !== 'MemberExpression' && n.type !== 'OptionalMemberExpression') return false;
		let o: B.Node = n.object;
		while (
			o.type === 'TSAsExpression' ||
			o.type === 'ParenthesizedExpression' ||
			o.type === 'TSNonNullExpression'
		)
			o = o.expression;
		return isNamed(o, name) && !isNamed(n.property, 'message') && !isNamed(n.property, 'name');
	}).length > 0;

/** The classes of the errors that JavaScript itself throws, when the program has them. */
export interface ErrorKinds {
	readonly type?: string;
	readonly range?: string;
	/** What `Promise.any` is rejected with. */
	readonly all?: string;
}

const isSettled = ({ arguments: [, how] }: B.CallExpression): boolean =>
	how?.type === 'StringLiteral' && how.value === 'allSettled';

export class ErrorObjects {
	/** The library's errors to the classes that stand for them. */
	private readonly classes = new Map<string, string>();

	constructor(private readonly project: Project) {}

	/** The class that stands for `SyntaxError`, when the program has one. */
	get syntaxError(): string | null {
		return this.classes.get('SyntaxError') ?? null;
	}

	/** The classes of the errors that JavaScript itself throws, which the program asks for. */
	get thrownByItself(): ErrorKinds {
		const [type, range, all] = ['TypeError', 'RangeError', 'AggregateError'].map((name) =>
			this.classes.get(name),
		);
		return { ...(type && { type }), ...(range && { range }), ...(all && { all }) };
	}

	/** The class of `Error`, once the program is rewritten to use it; null when Err is enough. */
	apply(): string | null {
		const own = new Set(this.project.classes().map((c) => c.name));
		const known = new Set([...ERRORS].filter((name) => !own.has(name)));
		for (const file of this.project.files) this.setup(file);
		if (!known.has('Error') || !this.project.files.some((f) => this.asks(f, known))) return null;
		const used = new Set<string>(['Error']);
		for (const { program } of this.project.files)
			for (const n of find(program, (n): n is B.Identifier => isNamed(n)))
				if (known.has(n.name)) used.add(n.name);
		// Text that is no JSON is a SyntaxError, where the program can tell.
		if (known.has('SyntaxError') && reads(this.project, 'name'))
			for (const { program } of this.project.files)
				if (find(program, (n): n is B.Node => isMember(n, 'JSON', 'parse')).length)
					used.add('SyntaxError');
		if (known.has('AggregateError') && reads(this.project, 'errors'))
			for (const { program } of this.project.files)
				if (find(program, (n): n is B.Node => isMember(n, 'Promise', 'any')).length)
					used.add('AggregateError');
		for (const name of used) this.classes.set(name, this.project.names.fresh(`Ts${name}`));
		for (const { program } of this.project.files) this.rename(program);
		this.project.files[0]?.program.body.push(...this.written());
		return this.classes.get('Error') ?? null;
	}

	/**
	 * `Error.captureStackTrace(...)`, and `Object.setPrototypeOf(this, ...)`, which only an old
	 * compile target needs: VBA has neither a stack nor prototypes.
	 */
	private setup(file: HandFile): void {
		rewrite(file.program, (n) => {
			const list = (n as { body?: unknown }).body;
			if (!Array.isArray(list)) return;
			for (const s of [...list] as B.Statement[]) {
				const e = s.type === 'ExpressionStatement' ? s.expression : null;
				const callee = e?.type === 'CallExpression' ? e.callee : null;
				const trace =
					(callee && isMember(callee, 'Error', 'captureStackTrace')) ||
					(s.type === 'IfStatement' &&
						!s.alternate &&
						find(s.test, (t): t is B.Node => isMember(t, 'Error', 'captureStackTrace')).length > 0);
				const prototype =
					callee &&
					isMember(callee, 'Object', 'setPrototypeOf') &&
					(e as B.CallExpression).arguments[0]?.type === 'ThisExpression';
				if (!trace && !prototype) continue;
				this.project.note(
					file,
					s,
					'Nothing is written for this: a VBA object has neither a prototype to set nor a stack to capture',
				);
				list.splice(list.indexOf(s), 1);
			}
		});
	}

	/** Whether a file uses errors in a way that VBA's Err has no place for. */
	private asks({ program }: HandFile, known: ReadonlySet<string>): boolean {
		const named = reads(this.project, 'name');
		// (`result.reason.message` is asked of what was thrown, whoever threw it.)
		const settles = reads(this.project, 'reason');
		let found = false;
		rewrite({ type: 'File', program } as unknown as B.Node, (n, parent) => {
			if (n.type === 'ClassDeclaration' && isNamed(n.superClass) && known.has(n.superClass.name))
				found = true;
			found ||= settles && supportName(n) === 'PromiseJoin' && isSettled(n as B.CallExpression);
			if (n.type === 'BinaryExpression' && n.operator === 'instanceof')
				found ||= isNamed(n.right) && known.has(n.right.name);
			if ((n.type === 'NewExpression' || n.type === 'CallExpression') && isNamed(n.callee)) {
				const { name } = n.callee;
				if (!known.has(name)) return;
				const plain =
					parent?.type === 'ThrowStatement' &&
					n.type === 'NewExpression' &&
					n.arguments.length < 2 &&
					name !== 'AggregateError' &&
					(name === 'Error' || !named);
				found ||= !plain;
			}
			if (n.type === 'CatchClause' && isNamed(n.param)) found ||= asksMore(n.body, n.param.name);
			if (n.type === 'ThrowStatement')
				found ||=
					n.argument.type === 'ObjectExpression' ||
					(n.argument.type === 'NewExpression' &&
						isNamed(n.argument.callee) &&
						!/Error$/.test(n.argument.callee.name));
			if (n.type === 'TSTypeReference' && isNamed(n.typeName) && known.has(n.typeName.name))
				found ||= parent?.type !== 'TSAsExpression';
		});
		return found;
	}

	private rename(program: B.Program): void {
		const to = (n: B.Node | null | undefined): string | undefined =>
			isNamed(n) ? this.classes.get(n.name) : undefined;
		rewrite(program, (n, parent) => {
			if (n.type === 'ClassDeclaration' && to(n.superClass))
				n.superClass = Object.assign(id(to(n.superClass) as string), { loc: n.superClass?.loc });
			if (n.type === 'BinaryExpression' && n.operator === 'instanceof' && to(n.right))
				n.right = id(to(n.right) as string);
			if (n.type === 'TSTypeReference' && isNamed(n.typeName) && to(n.typeName))
				n.typeName = id(to(n.typeName) as string);
			if (n.type !== 'NewExpression' && n.type !== 'CallExpression') return;
			const cls = to(n.callee);
			if (cls === undefined) return;
			// `throw new Error(m)` stays the Err.Raise it is.
			const plain = parent?.type === 'ThrowStatement' && n.arguments.length === 1;
			if (plain && isNamed(n.callee, 'Error') && n.arguments[0]?.type !== 'SpreadElement') return;
			return { ...n, type: 'NewExpression', callee: id(cls) } as B.NewExpression;
		});
	}

	/** The classes, with the parts of an error the program reads. */
	private written(): B.Statement[] {
		const cause = reads(this.project, 'cause');
		const stack = reads(this.project, 'stack');
		const base = this.classes.get('Error') as string;
		const out: B.Statement[] = [
			classOf(`class ${base} {
	name: string = 'Error';
	message: string = '';
	${cause ? 'cause: any;' : ''}
	${stack ? 'stack: string = "";' : ''}
	${[...this.project.caughtDetails].map((name) => `${name}?: any;`).join(' ')}
	constructor(message?: string${cause ? ', options?: Record<string, any>' : ''}) {
		this.message = message;
		${cause ? 'if (options) this.cause = options.cause;' : ''}
		${stack ? 'this.stack = message;' : ''}
	}
	toString(): string {
		if (this.message === '') return this.name;
		return this.name + ': ' + this.message;
	}
}`),
		];
		for (const [name, cls] of this.classes)
			if (cls !== base)
				out.push(
					classOf(
						name === 'AggregateError'
							? `class ${cls} extends ${base} {
	name: string = '${name}';
	errors: any;
	constructor(errors: any, message?: string${cause ? ', options?: Record<string, any>' : ''}) {
		super(message${cause ? ', options' : ''});
		this.errors = [...errors];
	}
}`
							: `class ${cls} extends ${base} { name: string = '${name}'; }`,
					),
				);
		for (const s of out) if (s.type === 'ClassDeclaration') (s.body as ClassOrigin).ofError = true;
		return out;
	}
}
