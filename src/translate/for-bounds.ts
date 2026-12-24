// What a For loop's bounds need before JavaScript compares them. Office converts the start, end and
// step of a declared counter to its type, and those of a Variant to the widest type of the three.
import type { Expression, ForStatement } from 'vba-interpreter/lang';
import type { StaticType } from 'vba-interpreter/semantic';
import type { BodyTranslator } from './body';
import { subtypeOf } from './numeric-variant';
import { literalNumber } from './stable';
import { checksOrder } from './value-first';

const WHOLE = ['Byte', 'Integer', 'Long', 'LongPtr', 'LongLong'];
const LIMITS: Readonly<Record<string, readonly [number, number]>> = {
	Byte: [0, 255],
	Integer: [-0x8000, 0x7fff],
	Long: [-0x80000000, 0x7fffffff],
};

/** A constant bound as a counter of type `name` takes it: rounded to even, if it fits. */
export function counterLiteral(name: string, value: number): number | undefined {
	if (name === 'Double') return value;
	const limits = LIMITS[name];
	if (!limits) return Number.isInteger(value) ? value : undefined;
	const down = Math.floor(value);
	const whole = value - down === 0.5 ? down + (down & 1) : Math.round(value);
	return whole >= limits[0] && whole <= limits[1] ? whole : undefined;
}

/** Whether a bound has to be converted to the type of a declared counter first. */
export function convertsBound(body: BodyTranslator, e: Expression, counter: StaticType): boolean {
	if (counter.kind !== 'scalar') return false;
	const literal = literalNumber(e);
	if (literal !== undefined) return counterLiteral(counter.name, literal) !== literal;
	const type = body.x.typeOf(e);
	if (type.kind !== 'scalar') return true;
	const from = type.enumName ? 'Long' : type.name;
	if (from === counter.name) return false;
	const [given, taken] = [WHOLE.indexOf(from), WHOLE.indexOf(counter.name)];
	if (given < 0) return true;
	if (counter.name === 'Double') return given > 2;
	if (taken < 0) return true;
	// One too large fails before the loop runs, which shows only where the error is handled.
	return given > taken && (taken > 2 || taken === 0 || checksOrder(body));
}

const NATIVE = new Set(['Byte', 'Integer', 'Long', 'Double', 'Single']);

/** Whether the bounds of a Variant counter have to be brought to one type first. */
export function mixesTypes(body: BodyTranslator, s: ForStatement): boolean {
	const { x } = body;
	const names = [s.start, s.end, ...(s.step ? [s.step] : [])].map((e) => {
		const type = subtypeOf(x, e);
		return type.kind !== 'scalar' ? null : type.enumName ? 'Long' : type.name;
	});
	const [first] = names;
	// JavaScript compares and adds numbers of any of these types alike: only their names differ.
	if (names.every((n) => n === null || NATIVE.has(n)) && !x.ctx.facts.namesTypes) return false;
	return (
		first === null ||
		first === 'Single' ||
		first === 'Boolean' ||
		first === 'String' ||
		names.some((n) => n !== first)
	);
}
