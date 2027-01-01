import type * as B from '@babel/types';
import { fixedStringAliasWidth } from '../bridge/fixed-string';
import { MODULE_METADATA, PRAGMA } from '../bridge/names';
import { moduleNameProblem } from '../bridge/vba-names';

const FIELDS =
	/^([A-Za-z][A-Za-z0-9_]{0,254}):(standard|class|form|document):(-|0|1):(-|Binary|Text|Database)(?::(basic|compatible))?$/;

function metadata(program: B.Program): RegExpExecArray | null {
	for (const directive of program.directives) {
		const value = directive.value.value;
		if (value.startsWith(MODULE_METADATA)) return FIELDS.exec(value.slice(MODULE_METADATA.length));
	}
	return null;
}

export function moduleMetadata(program: B.Program | null): {
	name: string;
	isClass: boolean;
	isForm: boolean;
	isDocument: boolean;
	basic: boolean;
	compatible: boolean;
} | null {
	const value = program && metadata(program);
	const name = value?.[1];
	return name && !moduleNameProblem(name)
		? {
				name,
				isClass: value?.[2] === 'class' || value?.[2] === 'form',
				isForm: value?.[2] === 'form',
				isDocument: value?.[2] === 'document',
				basic: !!value?.[5],
				compatible: value?.[5] === 'compatible',
			}
		: null;
}

/** `export type $VbaFixedString_3 = string`, which the translator writes above the options. */
function isFixedString(s: B.Statement): boolean {
	const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
	return d.type === 'TSTypeAliasDeclaration' && fixedStringAliasWidth(d.id.name) !== undefined;
}

/** Bring missing option pragmas back into the existing ordered module prelude, never a procedure. */
export function restoreModuleOptions(program: B.Program, comments: B.Comment[]): B.Comment[] {
	const value = metadata(program);
	if (!value?.[1] || moduleNameProblem(value[1])) return comments;
	const bodyLine =
		program.body.find((s) => s.type !== 'ImportDeclaration' && !isFixedString(s))?.loc?.start
			.line ?? Number.MAX_SAFE_INTEGER;
	const i = comments.findIndex((comment) => (comment.loc?.end.line ?? 0) >= bodyLine);
	const count = i < 0 ? comments.length : i;
	const prelude = comments.slice(0, count);
	const line = Math.min(bodyLine - 1, program.loc?.end.line ?? 0);
	const pos = { line, column: 0, index: 0 };
	const missing: B.Comment[] = [];
	for (const [option, argument] of [
		['Base', value[3]],
		['Compare', value[4]],
	] as const) {
		const pragma = new RegExp(`^ ?${PRAGMA} Option[ \t]+${option}\\b`, 'i');
		if (!argument || argument === '-' || prelude.some((c) => pragma.test(c.value))) continue;
		missing.push({
			type: 'CommentLine',
			value: ` ${PRAGMA} Option ${option} ${argument}`,
			loc: { start: pos, end: pos, filename: '', identifierName: undefined },
		});
	}
	return missing.length === 0 ? comments : [...prelude, ...missing, ...comments.slice(count)];
}
