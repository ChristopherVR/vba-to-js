// Asynchronous output of the translator (`async: true`) read back: VBA has no word for waiting,
// so `await`, `async` and the helpers' awaited forms become the synchronous code they stand for
// before a module is read, and give the same VBA. So does a variable of another module, which only a
// setter can write. Hand-written asynchronous code is not touched
// here: its substitutes say what VBA does with it.
import type * as B from '@babel/types';
import {
	ASSIGN_MEMBER,
	EACH_OF,
	PUT_REF,
	ENTER_CALL,
	INSPECT_VALUE,
	LEAVE_CALL,
	NEW_LATER,
	NEW_OBJECT,
	OWN_CELL,
	plainName,
	READ_ITEMS,
	READ_OPERAND,
	READ_VALUE,
	READ_VALUES,
	READ_VALUES_AT,
	READY,
} from '../bridge/async';
import { isHelpersSource } from './file-header';
import { identifiersIn } from './names-alloc';

type Any = Record<string, unknown>;

/** Helpers whose result is their argument, once awaited. */
const TRANSPARENT: ReadonlySet<string> = new Set([
	...[READ_VALUE, READ_OPERAND, READ_ITEMS, INSPECT_VALUE, READY, OWN_CELL],
]);

/** Rewrites a translated module in place. */
export function withoutWaiting(program: B.Program | null, helpersModule: string): void {
	if (program) new Synchronous(program, helpersModule).run();
}

class Synchronous {
	/** The helpers imported, by local name. */
	private readonly helpers = new Map<string, string>();
	/** Awaited forms to rename: `MsgBoxAsync` is `MsgBox`. */
	private readonly renamed = new Map<string, string>();

	constructor(
		private readonly program: B.Program,
		private readonly helpersModule: string,
	) {}

	run(): void {
		this.imports();
		// Parents before children, on an explicit stack: input may nest deeply.
		const stack: Any[] = [this.program as unknown as Any];
		for (let node = stack.pop(); node; node = stack.pop()) {
			this.visit(node);
			for (const [key, value] of Object.entries(node)) {
				if (key === 'loc' || key.endsWith('Comments') || typeof value !== 'object') continue;
				if (Array.isArray(value)) {
					const list = this.list(value);
					node[key] = list;
					for (const item of list) if (isNode(item)) stack.push(item);
				} else if (isNode(value)) {
					const next = this.unwrap(value);
					node[key] = next;
					stack.push(next);
				}
			}
		}
	}

	private imports(): void {
		const names = new Set<string>();
		identifiersIn(this.program, names);
		for (const s of this.program.body) {
			if (s.type !== 'ImportDeclaration' || !isHelpersSource(s.source.value, this.helpersModule))
				continue;
			for (const i of s.specifiers) {
				if (i.type !== 'ImportSpecifier' || i.imported.type !== 'Identifier') continue;
				const plain = plainName(i.imported.name);
				if (plain === undefined) {
					this.helpers.set(i.local.name, i.imported.name);
					continue;
				}
				// The module may have a procedure of the helper's name, as when it was translated.
				const taken = names.has(plain.toLowerCase()) && !this.imported(plain);
				if (i.local.name === i.imported.name && !taken) this.renamed.set(i.local.name, plain);
				i.imported = { ...i.imported, name: plain };
			}
		}
	}

	/** Whether the module also imports the synchronous form, under its own name. */
	private imported(name: string): boolean {
		return this.program.body.some(
			(s) =>
				s.type === 'ImportDeclaration' &&
				isHelpersSource(s.source.value, this.helpersModule) &&
				s.specifiers.some((i) => i.local.name === name),
		);
	}

	private visit(node: Any): void {
		switch (node.type) {
			case 'Identifier':
				node.name = this.renamed.get(node.name as string) ?? node.name;
				return;
			case 'ForOfStatement':
				node.await = false;
				return this.throughEnd(node);
			case 'ClassMethod': {
				const key = node.key as B.Identifier;
				if (node.async && key.name === 'Class_Initialize') {
					node.kind = 'constructor';
					node.key = { ...key, name: 'constructor' };
				}
				return this.synchronous(node);
			}
			case 'FunctionDeclaration':
			case 'FunctionExpression':
			case 'ArrowFunctionExpression':
				return this.synchronous(node);
			default:
				return;
		}
	}

	/** `for (x of eachOf(items, ...))` is a plain For Each: VBA empties the variable at its end. */
	private throughEnd(node: Any): void {
		const { right } = node as { right?: Any };
		if (right?.type !== 'CallExpression') return;
		const { callee, arguments: args } = right as unknown as B.CallExpression;
		if (callee.type !== 'Identifier') return;
		const name = this.renamed.get(callee.name) ?? this.helpers.get(callee.name);
		if (name === EACH_OF && args[0]) node.right = args[0];
	}

	private synchronous(node: Any): void {
		if (!node.async) return;
		node.async = false;
		const annotation = node.returnType as B.TSTypeAnnotation | null | undefined;
		const type = annotation?.typeAnnotation as (B.TSTypeReference & Any) | undefined;
		if (type?.type !== 'TSTypeReference' || (type.typeName as B.Identifier).name !== 'Promise')
			return;
		const args = (type.typeParameters ?? type.typeArguments) as
			| B.TSTypeParameterInstantiation
			| undefined;
		const [result] = args?.params ?? [];
		if (annotation && result) annotation.typeAnnotation = result;
	}

	/** Statements without the call-depth guard; arguments without the reads made before them. */
	private list(items: readonly unknown[]): unknown[] {
		const out: unknown[] = [];
		// Last item first, as a guard or a spread gives several items in its place.
		const work = [...items].reverse();
		while (work.length > 0) {
			const item = work.pop();
			if (!isNode(item)) {
				out.push(item);
				continue;
			}
			const node = this.unwrap(item);
			const statements = this.guarded(node);
			const values = node.type === 'SpreadElement' ? this.values(node.argument as Any) : undefined;
			if (this.callOf(node.expression as Any | undefined)?.helper === ENTER_CALL) continue;
			if (statements) work.push(...[...statements].reverse());
			else if (values) work.push(...[...values].reverse());
			else out.push(node);
		}
		return out;
	}

	/** The body of `try { ... } finally { leaveCall(); }`. */
	private guarded(node: Any): readonly unknown[] | undefined {
		if (node.type !== 'TryStatement' || node.handler) return undefined;
		const [last, ...more] = ((node.finalizer as B.BlockStatement | null)?.body ??
			[]) as unknown as Any[];
		if (more.length > 0 || this.callOf(last?.expression as Any)?.helper !== LEAVE_CALL)
			return undefined;
		return (node.block as B.BlockStatement).body;
	}

	/** The arguments `...(await readValues(a, b))` spreads. */
	private values(spread: Any): readonly unknown[] | undefined {
		const read = this.callOf(this.unwrap(spread));
		if (read?.helper === READ_VALUES) return read.args;
		return read?.helper === READ_VALUES_AT ? read.args.slice(1) : undefined;
	}

	private callOf(node: Any | undefined): { helper: string; args: readonly Any[] } | undefined {
		if (node?.type !== 'CallExpression') return undefined;
		const callee = node.callee as Any;
		const helper = callee.type === 'Identifier' ? this.helpers.get(callee.name as string) : null;
		return helper ? { helper, args: node.arguments as Any[] } : undefined;
	}

	/** The collection of `Err.resumeItems(() => items)`, a For Each under On Error Resume Next. */
	private items(node: Any): Any | undefined {
		const callee = node.type === 'CallExpression' ? (node.callee as Any) : undefined;
		if (callee?.type !== 'MemberExpression') return undefined;
		const [object, property] = [callee.object as B.Identifier, callee.property as B.Identifier];
		const helper = this.helpers.get(object.name) ?? this.renamed.get(object.name);
		const [read] = node.arguments as Any[];
		return helper === 'Err' && property.name === 'resumeItems' && isNode(read?.body)
			? read.body
			: undefined;
	}

	/** The expression a waiting one stands for. */
	private unwrap(node: Any): Any {
		let out = node;
		for (;;) {
			if (out.type === 'AwaitExpression') {
				out = out.argument as Any;
				continue;
			}
			// `refTo(() => Total, let_Total).value` writes the variable of another module.
			const cell =
				out.type === 'MemberExpression' && (out.property as Any).name === 'value'
					? this.callOf(out.object as Any)
					: undefined;
			const read = cell?.helper === 'refTo' && cell.args[1] ? cell.args[0] : undefined;
			if (read?.type === 'ArrowFunctionExpression' && isNode(read.body)) return read.body;
			const items = this.items(out);
			if (items) {
				out = items;
				continue;
			}
			const call = this.callOf(out);
			const [first, second, third] = call?.args ?? [];
			if (!call || !first) return out;
			if (TRANSPARENT.has(call.helper)) out = first;
			else if (call.helper === NEW_OBJECT || call.helper === NEW_LATER)
				return { ...place(out), type: 'NewExpression', callee: first, arguments: [] };
			else if (call.helper === ASSIGN_MEMBER && second?.type === 'StringLiteral' && third)
				return {
					...place(out),
					type: 'AssignmentExpression',
					operator: '=',
					left: {
						...place(out),
						type: 'MemberExpression',
						object: first,
						property: { ...place(second), type: 'Identifier', name: second.value },
						computed: false,
					},
					right: third,
				};
			else if (call.helper === PUT_REF && second)
				return {
					...place(out),
					type: 'AssignmentExpression',
					operator: '=',
					left: {
						...place(out),
						type: 'MemberExpression',
						object: first,
						property: { ...place(first), type: 'Identifier', name: 'value' },
						computed: false,
					},
					right: second,
				};
			else return out;
		}
	}
}

const isNode = (value: unknown): value is Any =>
	typeof value === 'object' && value !== null && typeof (value as Any).type === 'string';

/** Where a node stands in the source. */
const place = (node: Any): Any => ({
	start: node.start,
	end: node.end,
	loc: node.loc,
	leadingComments: node.leadingComments,
	trailingComments: node.trailingComments,
});
