// A file with one class and nothing else is the module of that class. A pass may have written more
// into it (`invoice.ts` with `class Invoice`, whose generator method became a class of its own):
// what is not the class is then a module beside it, which needs another name.
import { isClassAlone } from '../exports';
import { moduleName, type Project } from './files';

export function classFiles(project: Project): void {
	const classes = new Set(project.classes().map((c) => c.name.toLowerCase()));
	for (const file of project.files) {
		const name = moduleName(file.fileName);
		if (classes.has(name.toLowerCase()) && !isClassAlone(file))
			project.rename(file, project.names.fresh(`${name}Module`));
	}
}
