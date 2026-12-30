// What a file says about itself before its declarations are read: the module name and kind its
// `// @vba` pragmas give, and whether it is in the translator's dialect (pragmas, or an import of
// the helpers module) or plain TypeScript.
import type * as B from '@babel/types';
import { fixedStringAliasWidth } from '../bridge/fixed-string';
import { PRAGMA } from '../bridge/names';
import { isFriendMetadata } from './friend-metadata';
import type { TsSource } from './source';
import { moduleMetadata } from './module-metadata';

/** The declaration a top-level statement holds (`export function f` is `function f`). */
export function declarationOf(s: B.Statement): B.Statement {
	if (s.type === 'ExportNamedDeclaration' && s.declaration) return s.declaration;
	return s;
}

/** Whether an import is of the helpers module (the translator's runtime). */
export const isHelpersSource = (source: string, helpersModule: string): boolean =>
	source === helpersModule ||
	source.endsWith('/helpers') ||
	source.endsWith('/helpers/index.ts') ||
	/(^|\/)vba-helpers(\.js)?$/.test(source);

/**
 * The module's header pragmas, and whether the file is in the translator's dialect: it has a
 * `// @vba` line or imports the helpers (VBA types and functions). Any other file is plain
 * TypeScript, which the substitutes translate with TypeScript's semantics.
 */
export function fileHeader(
	source: TsSource,
	helpersModule: string,
): {
	name: string | null;
	isClass: boolean;
	isForm: boolean;
	isDocument: boolean;
	translated: boolean;
} {
	const marker = moduleMetadata(source.program);
	let name: string | null = marker?.name ?? null;
	let isClass = marker?.isClass ?? false;
	let translated =
		marker !== null ||
		(source.program?.body ?? []).some((s) => {
			const d = declarationOf(s);
			return (
				(d.type === 'ImportDeclaration' && isHelpersSource(d.source.value, helpersModule)) ||
				(d.type === 'ClassDeclaration' && d.body.body.some(isFriendMetadata)) ||
				(d.type === 'TSTypeAliasDeclaration' &&
					!d.typeParameters &&
					d.typeAnnotation.type === 'TSStringKeyword' &&
					fixedStringAliasWidth(d.id.name) !== undefined)
			);
		});
	for (const c of source.comments) {
		const m = new RegExp(`^ ?${PRAGMA} (.*)$`).exec(c.value);
		if (!m) continue;
		translated = true;
		const text = m[1] as string;
		const vbName = /^Attribute\s+VB_Name\s*=\s*"([^"]+)"/i.exec(text);
		if (vbName) name = vbName[1] as string;
		if (/^VERSION\s+[\d.]+\s+CLASS/i.test(text)) isClass = true;
	}
	const isDocument = marker?.isDocument ?? false;
	return {
		name,
		isClass: isClass && !isDocument,
		isForm: marker?.isForm ?? false,
		isDocument,
		translated,
	};
}
