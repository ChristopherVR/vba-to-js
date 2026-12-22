// Enum members without a value count on from the one before ([MS-VBAL] 5.2.3.4).
import type { EnumMemberSymbol } from 'vba-interpreter/semantic';

const LAST = 2_147_483_647;

/** The member counts past the largest Long, from a number written before it: using it raises 6. */
export function overflows(member: EnumMemberSymbol): boolean {
	let steps = 0;
	let m = member;
	while (!m.value && m.previous) {
		steps++;
		m = m.previous;
	}
	return steps > 0 && m.value?.kind === 'NumberLiteral' && Number(m.value.value) + steps > LAST;
}
