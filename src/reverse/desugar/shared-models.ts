// The objects that other files make theirs from: `const shape = require('./shape')` with
// `Object.create(shape)`. The class of `shape` is exported for them (see object-prototypes.ts).
import type * as B from '@babel/types';
import { nameOf } from './constructor-bodies';
import { exportsOf } from './factory-files';
import { moduleName, type HandFile } from './files';
import { createdOf, type Model } from './prototype-forms';
import { find, id } from './rewrite';
import { code } from './steps/code';

interface Wanted {
	readonly to: B.Program;
	readonly local: string;
	readonly from: B.Program;
	readonly name: string;
	readonly at: B.ImportDeclaration;
}

export class SharedModels {
	/** What each file imports that it makes objects from, with the file and the name there. */
	private readonly wanted: Wanted[] = [];
	private readonly models = new Map<B.Program, ReadonlyMap<string, Model>>();

	constructor(private readonly files: readonly HandFile[]) {
		for (const { program: to } of files) {
			const isCall = (n: B.Node): n is B.CallExpression => n.type === 'CallExpression';
			const used = new Set(
				find(to, isCall).flatMap((n) => createdOf(n) ?? createdOf(n, true) ?? []),
			);
			for (const s of used.size ? to.body : []) {
				if (s.type !== 'ImportDeclaration') continue;
				const from = this.fileOf(s, to);
				for (const x of from ? s.specifiers : []) {
					const asked =
						x.type === 'ImportDefaultSpecifier'
							? 'default'
							: x.type === 'ImportSpecifier'
								? nameOf(x.imported)
								: null;
					const name = from && asked ? exportsOf(from).get(asked) : undefined;
					if (from && name && used.has(x.local.name))
						this.wanted.push({ to, local: x.local.name, from, name, at: s });
				}
			}
		}
	}

	private fileOf(s: B.ImportDeclaration, to: B.Program): B.Program | undefined {
		return this.files.find(
			(f) => f.program !== to && moduleName(f.fileName) === moduleName(s.source.value),
		)?.program;
	}

	/** The files, each after those that it takes an object from. */
	inOrder(): B.Program[] {
		const out: B.Program[] = [];
		const open = new Set<B.Program>();
		const visit = (p: B.Program): void => {
			if (open.has(p)) return;
			open.add(p);
			for (const w of this.wanted) if (w.to === p) visit(w.from);
			out.push(p);
		};
		for (const { program } of this.files) visit(program);
		return out;
	}

	/** The names in a file that others make objects from. */
	asked(program: B.Program): string[] {
		return this.wanted.flatMap((w) => (w.from === program ? [w.name] : []));
	}

	/** The models that a file imports, by their names there. */
	taken(program: B.Program): Map<string, Model> {
		const out = new Map<string, Model>();
		for (const { to, local, from, name } of this.wanted) {
			const model = to === program ? this.models.get(from)?.get(name) : undefined;
			if (model) out.set(local, { ...model, base: null, isForeign: true, given: new Set() });
		}
		return out;
	}

	/** Notes the models of a file, exports the classes that others ask for and imports theirs. */
	give(program: B.Program, models: ReadonlyMap<string, Model>): void {
		this.models.set(program, models);
		for (const name of new Set(this.asked(program))) {
			const cls = models.get(name)?.cls;
			if (cls) program.body.push(...code('export { $cls };', { cls }));
		}
		for (const { to, local, at } of this.wanted) {
			const model = to === program ? models.get(local) : undefined;
			if (!model?.isForeign) continue;
			at.specifiers.push({
				...{ type: 'ImportSpecifier', local: id(model.cls), imported: id(model.cls) },
			} as B.ImportSpecifier);
		}
	}
}
