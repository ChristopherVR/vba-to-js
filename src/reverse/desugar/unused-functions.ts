// The decorators of a program once they are applied: what nothing else uses is left out, as a
// function that takes what a decorator is given (a `context`) has nothing to do in VBA.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { rewrite } from './rewrite';

export class UnusedFunctions {
	/** The names of the decorators that were applied. */
	readonly used = new Set<string>();

	constructor(private readonly project: Project) {}

	/** The files that declare them. */
	homes(): HandFile[] {
		return this.project.files.filter(({ program }) =>
			program.body.some((s) => {
				const d = declared(s);
				if (d.type === 'FunctionDeclaration') return this.used.has(d.id?.name ?? '');
				return (
					d.type === 'VariableDeclaration' &&
					d.declarations.some((v) => v.id.type === 'Identifier' && this.used.has(v.id.name))
				);
			}),
		);
	}

	/** Leaves out the decorators, once nothing else uses them. */
	drop(): void {
		for (let again = true; again;) {
			again = false;
			for (const name of this.used) {
				if (this.usesOf(name)) continue;
				this.used.delete(name);
				again = true;
				for (const { program } of this.project.files) {
					program.body = program.body.filter((s) => {
						const d = declared(s);
						if (d.type === 'FunctionDeclaration') return d.id?.name !== name;
						if (d.type === 'VariableDeclaration')
							d.declarations = d.declarations.filter(
								(v) => !(v.id.type === 'Identifier' && v.id.name === name),
							);
						if (s.type === 'ImportDeclaration' || s.type === 'ExportNamedDeclaration') {
							const had = s.specifiers.length;
							s.specifiers = (s.specifiers as B.ImportSpecifier[]).filter(
								(x) => x.local?.name !== name,
							) as never;
							if (had && !(s.specifiers as unknown[]).length) return false;
						}
						return d.type !== 'VariableDeclaration' || d.declarations.length > 0;
					});
				}
			}
		}
	}

	private usesOf(name: string): boolean {
		return this.project.files.some(({ program }) => {
			let found = false;
			rewrite(program, (n, parent, key) => {
				if (n.type !== 'Identifier' || n.name !== name || !parent) return;
				const isOwn =
					/^(?:Import|Export)Specifier$/.test(parent.type) ||
					(key === 'id' && /^(?:FunctionDeclaration|VariableDeclarator)$/.test(parent.type)) ||
					((key === 'property' || key === 'key') && !(parent as { computed?: boolean }).computed);
				if (!isOwn) found = true;
			});
			return found;
		});
	}
}
