// The watches of a standalone module, which carries no compiler: the variables of the paused
// procedure by name. Anything else is answered as an expression that does not compile.
import type { Ref } from 'vba-interpreter/runtime';
import type { DebugTable } from '../../abi/debug-table';
import { readRef } from '../lazy';
import type { CompileWatch } from './watch-runner';

const REFUSED = 'A standalone module can evaluate only the name of a variable of the procedure';

export const plainWatches =
	(table: DebugTable): CompileWatch =>
	(procedure, _line, text, kind) => {
		const name = text.trim().toLowerCase();
		const variables = table.procedures[procedure]?.variables ?? [];
		const index = variables.findIndex((v) => v.toLowerCase() === name);
		if (kind !== 'value' || index < 0) return REFUSED;
		return { args: [{ from: 'frameRef', index }], run: (ref) => readRef(ref as Ref) };
	};
