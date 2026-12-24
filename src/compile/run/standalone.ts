// The program of a standalone module: `instantiate`, with the debugger of a module compiled for one.
import { plainWatches } from '../rt/debugger/plain-watch';
import { DebugSession, type ProgramDebugger } from '../rt/debugger/index';
import type { HostedProgram } from '../rt/host-options';
import { instantiate, type BodyLoader, type RunOptions } from './instantiate';
import type { PreparedProgram } from './prepared';

export interface StandaloneOptions extends RunOptions {
	/** Pauses the runs of a module compiled with `debugger: true`. */
	readonly debugger?: ProgramDebugger;
}

/** For a debug build that is given no debugger: its runs never pause. */
const IDLE: ProgramDebugger = { onPause: () => 'continue', settings: () => undefined };

export function createStandalone(
	prepared: PreparedProgram,
	load: BodyLoader,
	options: StandaloneOptions = {},
): HostedProgram {
	const { debug } = prepared;
	const host = options.debugger;
	if (host && !debug)
		throw new TypeError(
			'This module was compiled without `debugger: true`, so it cannot be paused',
		);
	if (!debug) return instantiate(prepared, load, options);
	const table = { ...debug, classes: new Map(debug.classes) };
	return instantiate(
		prepared,
		load,
		options,
		'',
		(services) => new DebugSession(host ?? IDLE, table, services, plainWatches(table, services)),
	);
}
