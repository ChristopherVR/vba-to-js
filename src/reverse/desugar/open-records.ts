// `label(user)` of `function label(x: { id: number })`: an object of a class where a record is asked
// for. Records are Dictionaries in VBA (`x("id")`), which an object of a class is not. A record type
// that the program also gives such objects to says nothing about them (`any`), so its members are
// looked up by name in what is there.
import type * as B from '@babel/types';
import { ANY } from './annotations';
import type { Project } from './files';
import { RecordFlow } from './record-flow';
import { copyOf, rewrite } from './rewrite';

/** Types that are made from the members of another. */
const DERIVES = /^(?:Pick|Omit|Partial|Required|Extract|Exclude|Parameters|ReturnType)$/;

const derives = (t: B.Node): boolean =>
	(t.type === 'TSTypeOperator' && t.operator === 'keyof') ||
	t.type === 'TSIndexedAccessType' ||
	t.type === 'TSIntersectionType' ||
	(t.type === 'TSTypeReference' &&
		t.typeName.type === 'Identifier' &&
		DERIVES.test(t.typeName.name));

export function openRecords(project: Project): void {
	if (project.files.every((f) => f.untyped)) return;
	const flow = new RecordFlow(project);
	const open = flow.find();
	if (!open.size) return;
	const isOpen = (t: B.Node): boolean => open.has(flow.keyOf(t) ?? '');
	for (const { program } of project.files)
		rewrite(program, (n, parent) => {
			if (derives(n)) return false;
			if (n.type === 'TSUnionType' && n.types.some(isOpen)) return copyOf(ANY);
			// (What a name stands for stays: other types may be made from it.)
			if (parent?.type === 'TSTypeAliasDeclaration' && n.type === 'TSTypeLiteral') return undefined;
			return isOpen(n) ? copyOf(ANY) : undefined;
		});
}
