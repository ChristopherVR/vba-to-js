// The names that keys of a program's Dictionaries can have. A member of a value of which nothing is
// known is read by name when the program runs only if a Dictionary may be what holds it; a name
// that only classes have is read as a member, as VBA does it itself.
import type * as B from '@babel/types';
import type { ClassInfo } from './class-info';
import { plain } from './array-changes';
import { isFunction, isNode, rewrite } from './desugar/rewrite';
import { keyOf } from './shapes';

const lower = (s: string): string => s.toLowerCase();

const calls = (n: B.Node, object: string, name: string): boolean =>
	n.type === 'CallExpression' &&
	n.callee.type === 'MemberExpression' &&
	n.callee.object.type === 'Identifier' &&
	n.callee.object.name === object &&
	n.callee.property.type === 'Identifier' &&
	n.callee.property.name === name;

/** Methods of texts, numbers and arrays: no key, unless the program has it as one. */
const LIBRARY: ReadonlySet<string> = new Set(
	[String.prototype, Number.prototype, Array.prototype].flatMap((p) =>
		Object.getOwnPropertyNames(p).filter(
			(name) =>
				!/^(?:constructor|length|link|big|small|sub|sup|bold|at|fill|values|keys|entries|find|search|match|anchor|blink|fixed|strike)$/.test(
					name,
				),
		),
	),
);

/** `o[key]`, where the key is no number that is written out. */
const isKeyed = (e: B.Node): boolean =>
	e.type === 'MemberExpression' && e.computed && keyOf(e.property, true) === null;

const isMember = (n: B.Node): n is B.MemberExpression | B.OptionalMemberExpression =>
	n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression';

const isMissing = (e: B.Node): boolean =>
	e.type === 'NullLiteral' || (e.type === 'Identifier' && e.name === 'undefined');

/** Whether a member is read to tell whether it is there. */
function isAsked(parent: B.Node, key: string): boolean {
	if (key === 'test' || parent.type === 'LogicalExpression') return true;
	if (parent.type === 'UnaryExpression') return /^(?:!|typeof)$/.test(parent.operator);
	return (
		parent.type === 'BinaryExpression' &&
		/^[!=]==?$/.test(parent.operator) &&
		isMissing(key === 'left' ? parent.right : parent.left)
	);
}

export class KeyNames {
	private readonly keys = new Set<string>();
	/** The keys that a function is written for. */
	private readonly functions = new Set<string>();
	/** Whether keys come from text that is read when the program runs. */
	private open = false;
	/** Whether keys are worked out where a value is stored: `row[head[i]] = value`. */
	private stores = false;
	/** The values that are asked whether they have a member: `x.tag !== undefined`. */
	private readonly asked = new Set<B.Node>();
	/** The names that caught values have. */
	private readonly caught = new Set<string>();

	constructor(
		programs: readonly (B.Program | null | undefined)[],
		private readonly classes: ReadonlyMap<string, ClassInfo>,
		/** The files of plain JavaScript, where nothing tells a record from an error. */
		untyped: ReadonlySet<B.Program> = new Set(),
	) {
		// `Array.from({ length: 3 })`: the object is no value of the program.
		const sizes = new Set<B.Node>();
		for (const program of programs)
			if (program)
				rewrite(program, (n, parent, key) => {
					if (untyped.has(program) && isMember(n) && parent && isAsked(parent, key))
						this.asked.add(plain(n.object));
					if (calls(n, 'Array', 'from')) {
						const [of] = (n as B.CallExpression).arguments;
						if (of?.type === 'ObjectExpression') for (const p of of.properties) sizes.add(p);
					}
					if (sizes.has(n)) return;
					if (n.type === 'ObjectProperty' || n.type === 'TSPropertySignature') {
						if (!isNode(n.key)) return;
						const name = keyOf(n.key, n.computed);
						if (name !== null) this.keys.add(name);
						// `{ [head[i]]: value }`: the key is one of the data.
						else if (untyped.has(program)) this.stores = true;
						if (name !== null && n.type === 'ObjectProperty' && isFunction(n.value))
							this.functions.add(name);
					}
					if (n.type === 'AssignmentExpression' && isKeyed(n.left) && untyped.has(program))
						this.stores = true;
					if (n.type === 'CatchClause' && n.param?.type === 'Identifier')
						this.caught.add(n.param.name);
					// (`e.message` is that of an error, whatever `e` was given by.)
					if (n.type === 'MemberExpression' && keyOf(n.property, n.computed) === 'message') {
						const of = plain(n.object);
						if (of.type === 'Identifier') this.caught.add(of.name);
					}
					if (calls(n, 'JSON', 'parse') || calls(n, 'Object', 'fromEntries')) this.open = true;
				});
	}

	/** Whether the program itself writes a key of that name. */
	isWritten(name: string): boolean {
		return this.keys.has(name);
	}

	/** Whether the program writes a key of that name, or reads keys when it runs. */
	isKey(name: string): boolean {
		return this.keys.has(name) || (this.open && !LIBRARY.has(name));
	}

	/**
	 * Whether an object of the program has a method of that name: one of a class, or a function that a
	 * field or a key holds.
	 */
	hasMethod(name: string): boolean {
		if (this.functions.has(name)) return true;
		return [...this.classes.values()].some((c) => {
			const m = c.members.get(lower(name));
			return m?.kind === 'method' || (m?.kind === 'field' && m.type?.callable === true);
		});
	}

	/** The procedure of TsSupport that reads `u.at(i)`: an object may have an `at` of its own. */
	get atReader(): 'AtOf' | 'ItemAt' {
		const hasOwn = this.isKey('at') || [...this.classes.values()].some((c) => c.members.has('at'));
		return hasOwn ? 'AtOf' : 'ItemAt';
	}

	/** Whether a member of that name of the value `of` may be an item of a Dictionary. */
	mayBeKey(name: string, from?: B.Node): boolean {
		const of = from && plain(from);
		if (this.isKey(name)) return true;
		// What a caught value is asked for.
		if (/^(?:message|name|stack|cause)$/.test(name)) {
			const isCaught = of?.type === 'Identifier' && this.caught.has(of.name);
			// (`report({ message: 'x' })` beside `report(error)`: a record lacks what an error has.)
			if (isCaught && this.keys.has('message')) return true;
			return name === 'name' && this.stores && !isCaught;
		}
		if (of && this.asked.has(of)) return true;
		return ![...this.classes.values()].some((c) => c.members.has(lower(name)));
	}
}
