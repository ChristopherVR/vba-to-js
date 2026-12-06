// The diagnostics the translator and the reverse translator report: every construct either
// translates or gets one, with the source span it is about, so nothing is dropped silently.
import type { Span } from 'vba-interpreter/lang';

export type { Span };

/** How serious a diagnostic is. */
export type DiagnosticSeverity = 'error' | 'warning' | 'info';

/**
 * What a diagnostic is about:
 * - `parse` and `semantic`: the source does not compile (from vba-interpreter or the TS parser);
 * - `unsupported`: a construct with no translation; the output raises error 445 there;
 * - `unstructured`: control flow (GoTo, GoSub, Resume) that no structured form or state machine
 *   can express (a state machine itself is exact and gets none);
 * - `semantics`: translated, but TypeScript behaves differently in a corner VBA defines;
 * - `subset`: TypeScript the reverse translator has no VBA form for (the message says why and
 *   what to write instead);
 * - `substitute`: TypeScript the reverse translator wrote as VBA that does the same job in another
 *   shape (a closure as a class, `for ... in` as `For Each` over the keys); the message names any
 *   difference in behaviour;
 * - `name`: a module or member name the output cannot hold as written (the module is skipped, or
 *   the name escaped).
 */
export type DiagnosticCode =
	| 'parse'
	| 'semantic'
	| 'unsupported'
	| 'unstructured'
	| 'semantics'
	| 'subset'
	| 'substitute'
	| 'name';

/** A problem found in one module, at a span of its source. */
export interface Diagnostic {
	readonly severity: DiagnosticSeverity;
	readonly code: DiagnosticCode;
	readonly message: string;
	/** The module (VBA module name, or TypeScript file name) the span belongs to. */
	readonly module: string;
	readonly span: Span;
}

/** Collects the diagnostics of one module. */
export class DiagnosticBag {
	readonly items: Diagnostic[] = [];

	constructor(readonly module: string) {}

	add(severity: DiagnosticSeverity, code: DiagnosticCode, message: string, span: Span): void {
		this.items.push({ severity, code, message, module: this.module, span });
	}

	error(code: DiagnosticCode, message: string, span: Span): void {
		this.add('error', code, message, span);
	}

	warning(code: DiagnosticCode, message: string, span: Span): void {
		this.add('warning', code, message, span);
	}

	info(code: DiagnosticCode, message: string, span: Span): void {
		this.add('info', code, message, span);
	}
}

/** The span of a whole input, for a diagnostic about the module rather than a place in it. */
export const START: Span = {
	start: { line: 1, column: 1, offset: 0 },
	end: { line: 1, column: 1, offset: 0 },
};

/** Builds a span from 1-based lines and columns and 0-based offsets. */
export const spanOf = (
	start: { line: number; column: number; offset: number },
	end: { line: number; column: number; offset: number },
): Span => ({ start, end });
