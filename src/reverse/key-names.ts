// The names that keys of a program's Dictionaries can have. A member of a value of which nothing is
// known is read by name when the program runs only if a Dictionary may be what holds it; a name
// that only classes have is read as a member, as VBA does it itself.
import type * as B from '@babel/types';
import type { ClassInfo } from './class-info';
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

export class KeyNames {
	private readonly keys = new Set<string>();
	/** The keys that a function is written for. */
	private readonly functions = new Set<string>();
	/** Whether keys come from text that is read when the program runs. */
	private open = false;

	constructor(
		programs: readonly (B.Program | null | undefined)[],
		private readonly classes: ReadonlyMap<string, ClassInfo>,
	) {
		// `Array.from({ length: 3 })`: the object is no value of the program.
		const sizes = new Set<B.Node>();
		for (const program of programs)
			if (program)
				rewrite(program, (n) => {
					if (calls(n, 'Array', 'from')) {
						const [of] = (n as B.CallExpression).arguments;
						if (of?.type === 'ObjectExpression') for (const p of of.properties) sizes.add(p);
					}
					if (sizes.has(n)) return;
					if (n.type === 'ObjectProperty' || n.type === 'TSPropertySignature') {
						if (!isNode(n.key)) return;
						const name = keyOf(n.key, n.computed);
						if (name !== null) this.keys.add(name);
						if (name !== null && n.type === 'ObjectProperty' && isFunction(n.value))
							this.functions.add(name);
					}
					if (calls(n, 'JSON', 'parse') || calls(n, 'Object', 'fromEntries')) this.open = true;
				});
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

	/** Whether a member of that name may be an item of a Dictionary. */
	mayBeKey(name: string): boolean {
		if (this.isKey(name)) return true;
		// What a caught value is asked for.
		if (/^(?:message|name|stack|cause)$/.test(name)) return false;
		for (const { members } of this.classes.values()) if (members.has(lower(name))) return false;
		return true;
	}
}
