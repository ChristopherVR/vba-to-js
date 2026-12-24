// Hand-written TypeScript in terms of less TypeScript: classes without inheritance, static or
// `#private` members, generators, local classes and tagged templates, rewritten in the syntax tree
// before anything reads it. The writers then meet only what they have a VBA form for, and what a
// pass leaves alone is refused where it is written.
import { localClasses } from './local-classes';
import { madeReceivers, plainCalls, plainTargets } from './calls';
import { Project, type HandFile } from './files';
import { caseNames } from './case-names';
import { constantCode } from './constant-code';
import { fetches } from './fetches';
import { formatters } from './formatters';
import { globals } from './globals';
import { generators } from './generators';
import { basesOf, dropDeclarations, Inheritance, type Bases } from './inherit';
import { ownNames } from './own-names';
import { promises } from './promises';
import { privateNames } from './private-names';
import { proxies } from './proxies';
import { Statics } from './statics';
import { symbols } from './symbols';
import { typeParameters } from './type-parameters';
import { libraryTypes } from './type-names';
import type { NameAllocator } from '../names-alloc';

export { moduleName, type HandFile } from './files';
export type { Bases } from './inherit';

/** Gives the classes others extend, each with those that extend it, by lower-case name. */
export function desugar(files: readonly HandFile[], names: NameAllocator): Bases {
	if (!files.length) return new Map();
	const project = new Project(files, names);
	caseNames(project);
	typeParameters(project);
	libraryTypes(project);
	constantCode(project);
	globals(project);
	symbols(project);
	proxies(project);
	formatters(project);
	fetches(project);
	promises(project);
	plainCalls(project);
	plainTargets(project);
	generators(project);
	localClasses(project);
	const classes = project.classes();
	const bases = basesOf(classes);
	for (const c of classes) privateNames(project, c);
	new Statics(project).move(classes);
	new Inheritance(project, classes).flatten();
	for (const c of classes) {
		dropDeclarations(c);
		ownNames(project, c);
	}
	madeReceivers(project);
	return bases;
}
