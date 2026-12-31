// Which parameters of the project's events are passed as a `Ref`.
import { implementedBy } from './members';
import type {
	BoundModule,
	BoundProcedure,
	BoundProgram,
	EventSymbol,
	ParamSymbol,
	StaticType,
} from 'vba-interpreter/semantic';

/** Whether VBA lets a parameter of the type be ByVal: an array and a record never are. */
export const isPassedByValue = (t: StaticType): boolean => t.kind !== 'array' && t.kind !== 'udt';

/**
 * Whether the code of an application or a library may call a procedure by what it is named after
 * (`Workbook_BeforeClose`, `mBook_BeforeSave`): VBA refuses a handler whose parameters are not
 * passed as the event declares them, so its ByRef parameters say so even when it writes none.
 */
export const answersOutside = (proc: BoundProcedure): boolean =>
	proc.module.hasMe &&
	proc.name.includes('_') &&
	implementedBy(proc.module, proc.name) === undefined;

/** Whether a Private Sub is named as a handler of the application, not of a variable's events. */
export const isHandler = (proc: BoundProcedure): boolean =>
	proc.kind === 'Sub' &&
	!proc.isPublic &&
	answersOutside(proc) &&
	!proc.module.eventHandlers.has(proc.name.slice(0, proc.name.lastIndexOf('_')).toLowerCase());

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
