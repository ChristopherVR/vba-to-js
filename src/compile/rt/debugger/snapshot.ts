// The read-only picture of the call stack `onPause` receives: bounded, frozen, primitives only.
import type { Ref } from 'vba-interpreter/runtime';
import type { ActiveFrame } from './frame';
import type { DebugFrame, DebugLocal, DebugPause } from './types';
import { LIMITS, type ValueReader } from './values';

function inspect(f: ActiveFrame, reader: ValueReader): DebugFrame {
	const { module, procedure, variables } = f.procedure;
	const locals: DebugLocal[] = [];
	variables.slice(0, LIMITS.slots).forEach((name, i) => {
		const value = reader.local(name.slice(0, LIMITS.name), f.refs[i] as Ref);
		if (value) locals.push(Object.freeze(value));
	});
	return Object.freeze({
		module: module.slice(0, LIMITS.name),
		procedure: procedure.slice(0, LIMITS.name),
		line: f.point?.line ?? 0,
		column: f.point?.column ?? 0,
		locals: Object.freeze(locals),
		...(variables.length > LIMITS.slots ? { localsTruncated: true as const } : {}),
	});
}

export function snapshot(
	stack: readonly ActiveFrame[],
	reason: DebugPause['reason'],
	reader: ValueReader,
): DebugPause {
	const shown = stack.slice(-LIMITS.frames).reverse();
	return Object.freeze({
		reason,
		stack: Object.freeze(shown.map((f) => inspect(f, reader))),
		...(stack.length > LIMITS.frames ? { stackTruncated: true as const } : {}),
	});
}
