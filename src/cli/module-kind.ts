// What kind of module a VBA file is. The editor exports the module of a sheet, a workbook or a
// document as a .cls file like that of a class, without saying which it is.
import { extname } from 'node:path';
import type { VbaModuleInput } from '../translate/index';

export interface VbaFile {
	readonly path: string;
	readonly name: string;
	readonly source: string;
}

const isTrue = (source: string, attribute: string): boolean =>
	new RegExp(`^Attribute[ \\t]+${attribute}[ \\t]*=[ \\t]*True\\b`, 'im').test(source);

/** A class makes itself ready or implements an interface; the module of a document never does. */
const CLASS_ONLY = /^[ \t]*(?:(?:private|public|friend)[ \t]+)?(?:sub[ \t]+class_(?:initialize|terminate)\b|implements[ \t])/im;

/** The source without what its texts and comments say. */
const codeOf = (source: string): string =>
	source.replace(/"[^"\r\n]*"/g, '""').replace(/'.*$/gm, '');

/**
 * The kinds of the files of one project. A module of a document has `VB_Base`, or, as the editor
 * exports it, an instance of its own (`VB_PredeclaredId`) that other projects see (`VB_Exposed`).
 * A class whose attributes were edited to say the same is told apart by what only a class can do.
 */
export function moduleKinds(files: readonly VbaFile[]): VbaModuleInput['kind'][] {
	const made = new Set<string>();
	for (const { source } of files)
		for (const m of codeOf(source).matchAll(/\b(?:new|implements)[ \t]+(?:\w+\.)?(\w+)/gi))
			made.add((m[1] as string).toLowerCase());
	return files.map(({ path, name, source }) => {
		const extension = extname(path).toLowerCase();
		if (extension === '.frm') return 'form';
		if (/^Attribute\s+VB_Base\s*=/im.test(source)) return 'document';
		if (extension !== '.cls' && !/^VERSION\s+[\d.]+\s+CLASS/im.test(source)) return 'standard';
		const own = isTrue(source, 'VB_PredeclaredId') && isTrue(source, 'VB_Exposed');
		return own && !made.has(name.toLowerCase()) && !CLASS_ONLY.test(source) ? 'document' : 'class';
	});
}
