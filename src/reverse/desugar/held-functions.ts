// `{ name: 'a', greet: hello }` and `C.prototype.start = once(...)`, where the function takes its
// `this` from the call (loose-this.ts): `a.greet()` hands it the object.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { isMember, memberName, type Access, type Methods } from './methods';
import { find, keyName } from './rewrite';

export class HeldFunctions {
	private names: ReadonlySet<string> | null = null;

	constructor(
		private readonly project: Project,
		private readonly methods: Methods,
		/** The functions that take their `this` from the call. */
		private readonly loose: ReadonlySet<B.Node>,
	) {}

	/** Whether a call is of such a function. */
	isHeld(c: Access): boolean {
		if (!this.loose.size || c.object.type === 'Super') return false;
		const name = memberName(c);
		this.names ??= this.found();
		return name !== null && this.names.has(name) && !this.methods.of(c);
	}

	/** The names that objects have for what a call has made, or for such a function. */
	private found(): ReadonlySet<string> {
		const names = new Set<string>();
		const add = (name: string | null | undefined, value: B.Node | null | undefined): void => {
			const v = value ? plain(value) : null;
			if (!name || !v || !this.isGiven(v)) return;
			names.add(name);
		};
		for (const { program } of this.project.files)
			for (const n of find(program, (_): _ is B.Node => true)) {
				if (n.type === 'ObjectProperty' || n.type === 'ClassProperty') add(keyName(n), n.value);
				if (n.type === 'AssignmentExpression' && isMember(n.left)) add(memberName(n.left), n.right);
			}
		return names;
	}

	private isGiven(v: B.Node): boolean {
		if (v.type === 'CallExpression') return true;
		if (v.type !== 'Identifier') return false;
		const f = this.methods.signatureOf(v);
		return !!f && this.loose.has(f as unknown as B.Node);
	}
}
