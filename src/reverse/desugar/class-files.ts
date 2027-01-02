// A file with one class and nothing else is the module of that class. A pass may have written more
// into it (`invoice.ts` with `class Invoice`, whose generator method became a class of its own):
// what is not the class is then a module beside it, which needs another name. So does `tokens.ts`
// where a class with a field `tokens` uses what the file has: `tokens.tokenize(s)` would be the field.
import type * as B from '@babel/types';
import { isActing } from '../acting-types';
import { isClassAlone } from '../exports';
import { declared, moduleName, type HandFile, type Project } from './files';
import { fileOf } from './own-type-names';
import { membersOf } from './receivers';
import { find, keyName } from './rewrite';

export function classFiles(project: Project): void {
	const classes = new Set(project.classes().map((c) => c.name.toLowerCase()));
	// (An interface with methods is a class module too: `Repo` beside `repo.ts`.)
	for (const { program } of project.files)
		for (const s of program.body) {
			const d = declared(s);
			if (d.type === 'TSInterfaceDeclaration' && isActing(d.body))
				classes.add(d.id.name.toLowerCase());
		}
	const hidden = hiddenFiles(project);
	for (const file of project.files) {
		const name = moduleName(file.fileName);
		const isClass = classes.has(name.toLowerCase());
		if (isClass ? !isClassAlone(file) : hidden.has(file))
			project.rename(file, project.names.fresh(`${name}Module`));
	}
}

/** The files that a class uses something of, and has a member named like. */
function hiddenFiles(project: Project): Set<HandFile> {
	const out = new Set<HandFile>();
	for (const { file, node } of project.classes()) {
		const members = new Set(membersOf(node).map((m) => keyName(m)?.toLowerCase()));
		const imported = file.program.body.flatMap((s) => {
			const from = s.type === 'ImportDeclaration' ? fileOf(project.files, s.source.value) : null;
			const isHidden = from && members.has(moduleName(from.fileName).toLowerCase());
			return isHidden ? [{ from, names: (s as B.ImportDeclaration).specifiers }] : [];
		});
		if (members.has(moduleName(file.fileName).toLowerCase())) out.add(file);
		if (!imported.length) continue;
		const used = new Set(
			find(node, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name),
		);
		for (const { from, names } of imported)
			if (names.some((x) => used.has(x.local.name))) out.add(from);
	}
	return out;
}
