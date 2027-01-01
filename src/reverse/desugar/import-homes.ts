// Which file an import takes its name from: two files of a program can have the same name.
import type * as B from '@babel/types';
import type { Binding, Bindings } from './steps/bindings';

export class ImportHomes {
	private readonly homes = new Map<B.Node, Bindings>();

	constructor(
		programs: readonly B.Program[],
		/** The names of each program, in the same order. */
		private readonly bindings: readonly Bindings[],
		/** The program of the file that a path names. */
		named: (source: string) => B.Program | null | undefined,
	) {
		for (const program of programs)
			for (const s of program.body) {
				const from = s.type === 'ImportDeclaration' && named(s.source.value);
				const home = from && bindings[programs.indexOf(from)];
				if (home) for (const x of s.specifiers) this.homes.set(x, home);
			}
	}

	/** What an import names, where it is declared. */
	declared(b: Binding): Binding | null {
		if (b.node.type !== 'ImportSpecifier') return null;
		const { imported } = b.node;
		const name = imported.type === 'Identifier' ? imported.name : imported.value;
		const own = this.homes.get(b.node)?.top.get(name);
		if (own && own.kind !== 'import') return own;
		// A file that passes on what another one declares.
		for (const { top } of this.bindings) {
			const found = top.get(name);
			if (found && found.kind !== 'import') return found;
		}
		return null;
	}
}
