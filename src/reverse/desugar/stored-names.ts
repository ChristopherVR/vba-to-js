// `obj[name] = function (...args) { ... }` in `wrap(obj, name)`: which methods of which objects get
// another function. The calls say it, `wrap(api, 'load')`, or the list that a loop goes through.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { text } from './constant-folding';
import type { Project } from './files';
import { isMember, memberName, type Access, type Methods } from './methods';
import type { Holder } from './receivers';
import { find, isFunction, keyName } from './rewrite';
import type { Binding } from './steps/bindings';
import { given, nameOfFunction } from './said-options';

const isArray = (n: B.Node | null): n is B.ArrayExpression => n?.type === 'ArrayExpression';

export class StoredNames {
	constructor(
		private readonly project: Project,
		private readonly methods: Methods,
	) {}

	/** The objects and the names that `o[key]` may mean, as far as the program shows them. */
	of(e: Access): { own: Holder; name: string }[] {
		const said = memberName(e);
		const names =
			said !== null
				? [said]
				: this.values(e.property).flatMap((v) => (v?.type === 'StringLiteral' ? [v.value] : []));
		const known = this.methods.receivers.of(e.object);
		const objects = known ? [known] : this.values(e.object).map((v) => v && this.holder(v));
		return [...new Set(objects)].flatMap((own) =>
			own && own !== 'other' ? [...new Set(names)].map((name) => ({ own, name })) : [],
		);
	}

	private holder(e: B.Node): Holder | 'other' | null {
		return this.methods.receivers.of(e);
	}

	/** What a parameter is given by the calls, or what a loop gives its variable. */
	private values(e: B.Node): readonly (B.Node | null)[] {
		const b = e.type === 'Identifier' ? this.methods.binding(e) : null;
		if (!b || b.uses.some((u) => u.write)) return [];
		if (b.kind === 'variable') {
			if (!b.header || b.loop?.type !== 'ForOfStatement') return [];
			return this.items(plain(b.loop.right));
		}
		return b.kind === 'parameter' ? this.arguments(b) : [];
	}

	/** What the list of a loop holds: one that is written out, or the rest of the arguments. */
	private items(list: B.Node): readonly (B.Node | null)[] {
		if (isArray(list)) return list.elements;
		if (list.type === 'CallExpression') return this.keys(list);
		const b = list.type === 'Identifier' ? this.methods.binding(list) : null;
		if (!b || b.uses.some((u) => u.write)) return [];
		if (b.node.type === 'RestElement') return this.arguments(b);
		const of = b.node.type === 'VariableDeclarator' ? [b.node.init ?? null] : this.arguments(b);
		return of.flatMap((v) =>
			v && isArray(plain(v)) ? (plain(v) as B.ArrayExpression).elements : [],
		);
	}

	/** The names of `Object.keys(api)`. */
	private keys({ callee: f, arguments: [of] }: B.CallExpression): readonly B.Node[] {
		if (!isMember(f) || f.object.type !== 'Identifier' || f.object.name !== 'Object') return [];
		const own = memberName(f) === 'keys' && of ? this.holder(of) : null;
		if (!own || own === 'other' || own.type !== 'ObjectExpression') return [];
		return own.properties.flatMap((p) => text(keyName(p) ?? ''));
	}

	/** What `names.forEach((name) => { ... })` gives its function. */
	private walked(program: B.Program, f: B.Node): readonly (B.Node | null)[] {
		const [n] = find(
			program,
			(c): c is B.CallExpression => c.type === 'CallExpression' && c.arguments[0] === f,
		);
		const isWalk = n && isMember(n.callee) && memberName(n.callee) === 'forEach';
		return isWalk ? this.items(plain((n.callee as B.MemberExpression).object)) : [];
	}

	/** What the calls of a function give a parameter. */
	private arguments(b: Binding): readonly (B.Node | null)[] {
		const f = b.fn;
		if (b.kind !== 'parameter' || !f || !isFunction(f)) return [];
		const place = (f.params as B.Node[]).indexOf(b.node);
		const home = this.project.files.find(
			({ program }) => find(program, (n): n is B.Node => n === f).length,
		);
		const name = home && place >= 0 ? nameOfFunction(home.program, f) : null;
		if (name === null) return home && place === 0 ? this.walked(home.program, f) : [];
		return given(this.project, name, place, b.node.type === 'RestElement') ?? [];
	}
}
