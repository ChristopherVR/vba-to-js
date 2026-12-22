// The debugger's options as a run uses them: validated, copied, breakpoints indexed by module.
import { VbaAbort } from 'vba-interpreter/runtime';
import type { DebugBreakpoint, ProgramDebugger } from './types';

/** An answer or callback of the debugger that cannot be used: error 51, outside `On Error`. */
export const failure = () =>
	new VbaAbort('internal', 'Invalid debugger response or debugger callback failed');

export type Points = ReadonlyMap<string, ReadonlySet<number>>;

export interface RunSettings {
	readonly lines: Points;
	readonly entry: boolean;
}

function index(points: readonly DebugBreakpoint[]): Points {
	const lines = new Map<string, Set<number>>();
	if (!Array.isArray(points) || points.length > 1024)
		throw new RangeError('Invalid debugger breakpoint list');
	for (const point of points) {
		if (
			!Number.isSafeInteger(point.line) ||
			point.line < 1 ||
			typeof point.module !== 'string' ||
			point.module.length > 128
		)
			throw new RangeError('Invalid debugger breakpoint');
		const key = point.module.toLowerCase();
		const set = lines.get(key) ?? new Set<number>();
		set.add(point.line);
		lines.set(key, set);
	}
	return lines;
}

export class DebugSettings {
	private readonly lines: Points;

	constructor(private readonly host: ProgramDebugger) {
		this.lines = index(host.breakpoints ?? []);
	}

	/** What the run starting now uses; undefined when the host does not debug it. */
	sample(): RunSettings | undefined {
		try {
			const settings = this.host.settings ? this.host.settings() : {};
			if (settings === undefined) return undefined;
			if (settings instanceof Promise) {
				settings.catch(() => undefined);
				throw failure();
			}
			if (
				!settings ||
				typeof settings !== 'object' ||
				Array.isArray(settings) ||
				(settings.breakOnEntry !== undefined && typeof settings.breakOnEntry !== 'boolean')
			)
				throw failure();
			return {
				lines: settings.breakpoints === undefined ? this.lines : index(settings.breakpoints),
				entry: settings.breakOnEntry ?? this.host.breakOnEntry ?? false,
			};
		} catch {
			throw failure();
		}
	}
}
