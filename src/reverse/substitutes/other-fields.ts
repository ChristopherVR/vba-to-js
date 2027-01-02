// Tells the support module which classes of the program have objects with fields of their own
// (desugar/open-classes.ts).
import type { ClassOrigin } from '../desugar/class-origin';
import { vbaIdentifier } from '../own-names';
import type { ProgramInfo } from '../program-info';
import type { SupportLibrary } from '../support';
import { ORDER_PROCEDURES } from '../support-order';
import { assignOthers, othersOf } from '../support-others';
import type { SupportProcedure } from '../support-procedure';

export function provideOthers(program: ProgramInfo, support: SupportLibrary): void {
	const classes: string[] = [];
	let field = '';
	for (const { name, kind, handwritten } of program.files) {
		const d = kind === 'class' && handwritten ? program.classDeclaration(name) : null;
		const others = d && (d.body as ClassOrigin).others;
		if (!others) continue;
		classes.push(vbaIdentifier(name));
		field = vbaIdentifier(others);
	}
	if (!classes.length) return;
	support.provide('OthersOf', () => othersOf(classes, field));
	support.replace(assignOthers(ORDER_PROCEDURES['AssignFields'] as SupportProcedure));
}
