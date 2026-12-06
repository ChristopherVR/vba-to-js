// Messages between the playground page and its Worker. Only plain data crosses the boundary.
import type { VbaRunStatus } from 'vba-interpreter';

/** One coloured run of the VBA source, from vba-interpreter's highlighter. */
export interface Token {
	readonly kind: string;
	readonly start: number;
	readonly end: number;
}

/** A problem the parser, binder or compiler found. */
export interface Problem {
	readonly line: number;
	readonly message: string;
	readonly severity: 'error' | 'warning';
}

/** Code written from the source: its text and what did not translate exactly. */
export interface Written {
	readonly code: string;
	readonly problems: readonly Problem[];
	readonly ms: number;
}

/** What the page shows about the source before anything runs. */
export interface Analysis {
	readonly macros: readonly { readonly name: string; readonly canRun: boolean }[];
	readonly problems: readonly Problem[];
	readonly tokens: readonly Token[];
	/** The JavaScript `compileToSource` generates (line tracking on, as `compileProgram` runs it). */
	readonly javascript: string;
	readonly compileMs: number;
	/** The TypeScript `translateModule` writes. */
	readonly typescript: Written;
	/** That TypeScript written back as VBA by `reverseModule`, with its highlighting. */
	readonly reversed: Written & { readonly tokens: readonly Token[] };
}

/** How one executor's run ended, what it printed and what it cost. */
export interface Outcome {
	readonly status: VbaRunStatus;
	readonly detail: string;
	readonly printed: readonly string[];
	readonly steps: number;
	/** Time to create the program (parse, bind and, for the compiler, generate and load). */
	readonly prepareMs: number;
	readonly runMs: number;
}

export type Executor = 'compiled' | 'interpreted';

export type ToWorker =
	| { readonly type: 'analyze'; readonly id: number; readonly source: string }
	| {
			readonly type: 'run';
			readonly id: number;
			readonly source: string;
			readonly macro: string;
			readonly executor: Executor;
	  };

export type FromWorker =
	| { readonly type: 'analysis'; readonly id: number; readonly analysis: Analysis }
	| { readonly type: 'done'; readonly id: number; readonly outcome: Outcome };
