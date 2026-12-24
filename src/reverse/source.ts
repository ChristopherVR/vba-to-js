// A TypeScript file as the reverse translator reads it: the syntax tree from @babel/parser (with
// the `typescript` plugin), its comments in source order, and spans in the shape the diagnostics
// use (1-based lines and columns).
import { parse } from '@babel/parser';
import type * as B from '@babel/types';
import type { DiagnosticBag, Span } from '../front/diagnostics';
import { restoreModuleOptions } from './module-metadata';

/** Source text larger than this is refused rather than parsed. */
export const MAX_SOURCE_LENGTH = 8 * 1024 * 1024;

export interface TsSource {
	/** The program, or null when the file could not be parsed at all. */
	readonly program: B.Program | null;
	/** Every comment, in source order. */
	readonly comments: readonly B.Comment[];
	/** The source lines (without line breaks). */
	readonly lines: readonly string[];
}

const ORIGIN = { line: 1, column: 1, offset: 0 };

/** The span of a node (or comment) of the tree. */
export function spanOf(n: {
	readonly loc?: B.SourceLocation | null | undefined;
	/** Where a node made by a desugaring pass comes from. */
	readonly from?: B.SourceLocation | null | undefined;
}): Span {
	const loc = n.loc ?? n.from;
	if (!loc) return { start: ORIGIN, end: ORIGIN };
	return {
		start: { line: loc.start.line, column: loc.start.column + 1, offset: loc.start.index },
		end: { line: loc.end.line, column: loc.end.column + 1, offset: loc.end.index },
	};
}

/** Parses a TypeScript module; syntax errors become `parse` diagnostics. */
export function parseTs(source: string, bag: DiagnosticBag): TsSource {
	if (source.length > MAX_SOURCE_LENGTH) {
		bag.error('parse', `The file is larger than ${MAX_SOURCE_LENGTH} characters`, spanOf({}));
		return { program: null, comments: [], lines: [] };
	}
	const lines = source.split(/\r\n|\r|\n|\u2028|\u2029/);
	try {
		const file = parse(source, {
			sourceType: 'module',
			// Decorators are parsed so that the reverse translator can refuse them with a reason.
			plugins: ['typescript', 'decorators-legacy', 'decoratorAutoAccessors'],
			errorRecovery: true,
		});
		for (const e of file.errors ?? []) {
			const loc = (e as { loc?: { line: number; column: number; index: number } }).loc;
			const at = loc ? { line: loc.line, column: loc.column + 1, offset: loc.index } : ORIGIN;
			bag.error('parse', e.reasonCode ?? String(e), { start: at, end: at });
		}
		return {
			program: file.program,
			comments: restoreModuleOptions(file.program, file.comments ?? []),
			lines,
		};
	} catch (e) {
		const loc = (e as { loc?: { line: number; column: number; index?: number } }).loc;
		const at = loc ? { line: loc.line, column: loc.column + 1, offset: loc.index ?? 0 } : ORIGIN;
		bag.error('parse', e instanceof Error ? e.message : String(e), { start: at, end: at });
		return { program: null, comments: [], lines };
	}
}
