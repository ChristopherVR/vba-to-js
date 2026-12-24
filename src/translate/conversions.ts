// Office converts the arguments of a call to the types of its parameters once all of them have run;
// the TypeScript converts each where it stands. Where that can fail, `Take text, Next()` has to run
// Next before it finds that the text is no number.
import type { Expression } from 'vba-interpreter/lang';
import type { BoundProgram, StaticType } from 'vba-interpreter/semantic';
import { callsIn } from '../order/deferred';
import type { Effects } from './effects';
import type { ProcedureCall } from './sequence';

/** From the narrowest number on: a wider one may not fit. */
const WIDTHS = ['Byte', 'Integer', 'Long', 'LongLong', 'Currency', 'Single', 'Double'];

/** Whether giving a value of type `from` to a parameter of type `to` can raise an error. */
function canFail(from: StaticType, to: StaticType): boolean {
	// Only Null does not convert to a String.
	if (to.kind !== 'scalar' || to.name === 'String') return false;
	if (from.kind === 'variant') return true;
	if (from.kind !== 'scalar' || from.enumName || to.enumName) return false;
	if (from.name === 'String') return true;
	return WIDTHS.includes(to.name) && WIDTHS.indexOf(from.name) > WIDTHS.indexOf(to.name);
}

/** The calls in arguments that run although an argument before them does not convert. */
export function calledBeforeConversions(
	bound: BoundProgram,
	effects: Effects,
	{ group, site }: ProcedureCall,
): Expression[] {
	const params = group.reader?.params ?? [];
	const given = site.params.map((a) => a?.expression ?? undefined);
	const first = given.findIndex(
		(e, i) =>
			e &&
			params[i] &&
			site.params[i]?.passing !== 'ref' &&
			!e.kind.endsWith('Literal') &&
			canFail(bound.typeOf(e), params[i].type),
	);
	if (first < 0) return [];
	return given
		.slice(first + 1)
		.flatMap((e) => (e && effects.shows(e) ? callsIn(bound, e) : []))
		.filter((e) => effects.shows(e));
}
