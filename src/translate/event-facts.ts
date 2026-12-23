// Which parameters of the project's events are passed as a `Ref`.
import type {
	BoundModule,
	BoundProcedure,
	BoundProgram,
	EventSymbol,
	ParamSymbol,
} from 'vba-interpreter/semantic';

/** The handlers of each event: `<variable>_<Event>` Subs of modules with a WithEvents variable. */
export function handlers(bound: BoundProgram): [EventSymbol, BoundProcedure][] {
	const out: [EventSymbol, BoundProcedure][] = [];
	for (const m of bound.modules) {
		for (const [variable, handlers] of m.eventHandlers) {
			const v = m.variables.find((x) => x.name.toLowerCase() === variable);
			const source =
				v?.type.kind === 'object' && v.type.classModule
					? bound.module(v.type.classModule)
					: undefined;
			for (const [name, proc] of handlers) {
				const event = (source as BoundModule | undefined)?.events.find(
					(e) => e.name.toLowerCase() === name,
				);
				if (event) out.push([event, proc]);
			}
		}
	}
	return out;
}

/** An event parameter one handler writes is a `Ref` in every handler. */
export function eventRefs(
	all: readonly [EventSymbol, BoundProcedure][],
	refParams: Set<ParamSymbol>,
): Map<EventSymbol, Set<number>> {
	const out = new Map<EventSymbol, Set<number>>();
	for (const [event, proc] of all) {
		proc.params.forEach((p, i) => {
			if (!refParams.has(p)) return;
			let refs = out.get(event);
			if (!refs) out.set(event, (refs = new Set()));
			refs.add(i);
		});
	}
	for (const [event, proc] of all) {
		for (const i of out.get(event) ?? []) {
			const p = proc.params[i];
			if (p) refParams.add(p);
		}
	}
	return out;
}
