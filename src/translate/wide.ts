import type { StaticType } from 'vba-interpreter/semantic';

/** Some scalars can require a payload wider than a native Double. */
export function wideNumber(type: StaticType): boolean {
	return (
		type.kind === 'scalar' && ['LongLong', 'LongPtr', 'Currency', 'Decimal'].includes(type.name)
	);
}
