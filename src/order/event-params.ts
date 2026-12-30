// The declared type of an event's parameter, which the binder keeps as it was written. RaiseEvent
// converts what it is given to that type before any handler runs, and when there is none.
import type { Parameter } from 'vba-interpreter/lang';
import {
	libraryEnum,
	OBJECT,
	scalarType,
	VARIANT,
	type BoundModule,
	type BoundProgram,
	type ScalarTypeName,
	type StaticType,
} from 'vba-interpreter/semantic';

const SUFFIXES: Readonly<Record<string, ScalarTypeName>> = {
	'%': 'Integer',
	'&': 'Long',
	'^': 'LongLong',
	'!': 'Single',
	'#': 'Double',
	'@': 'Currency',
	$: 'String',
};

/** The type a parameter without `As` has by its suffix or a DefType statement of its module. */
export function impliedType(module: BoundModule | undefined, p: Parameter): StaticType {
	const suffixed = p.name.suffix ? SUFFIXES[p.name.suffix] : undefined;
	if (suffixed) return scalarType(suffixed);
	const first = p.name.name.charAt(0);
	const letter = first.toLowerCase();
	const type =
		first > '\u007f'
			? module?.defInternational
			: module?.defObjects.has(letter)
				? 'Object'
				: module?.defTypes.get(letter);
	if (type === 'Object') return OBJECT;
	return type ? scalarType(type) : VARIANT;
}

/** The type of an event's parameter when a value is converted to it; null for any other. */
export function eventParamType(
	bound: BoundProgram,
	module: BoundModule,
	p: Parameter,
): StaticType | null {
	if (p.isArray) return null;
	const written = p.asClause?.type;
	if (!written) {
		const type = impliedType(module, p);
		return type.kind === 'object' ? null : type;
	}
	const { builtin } = written;
	if (builtin === 'Variant') return VARIANT;
	if (builtin === 'Any' || builtin === 'Object') return null;
	if (builtin) return scalarType(builtin);
	const name = (written.parts.at(-1)?.name ?? written.name).toLowerCase();
	const isEnum =
		bound.modules.some((m) => m.enums.some((e) => e.name.toLowerCase() === name)) ||
		(!bound.modules.some((m) => m.name.toLowerCase() === name) && libraryEnum(name));
	return isEnum ? scalarType('Long') : null;
}
