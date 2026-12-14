import { listProcedures, type ProcedureInfo } from 'vba-interpreter/lang';
import type { ProcedureKind } from './context';
import type { ReversedModuleKind } from './options';
import { InvalidVbaOutput } from './writer';

export interface PlannedProcedure {
	readonly name: string;
	readonly kind: ProcedureKind;
	readonly scope: ProcedureInfo['scope'];
}

/** Check the complete module before it can be returned or written to a file. */
export function verifyVbaOutput(
	code: string,
	kind: ReversedModuleKind,
	planned: readonly PlannedProcedure[],
	basic = false,
): void {
	let actual: ProcedureInfo[];
	try {
		actual = listProcedures(code, { moduleKind: kind, parse: { basic } });
	} catch {
		throw new InvalidVbaOutput('the generated VBA could not be parsed');
	}
	const matches =
		actual.length === planned.length &&
		planned.every((p, i) => {
			const a = actual[i];
			const name = p.name.startsWith('[') ? p.name.slice(1, -1) : p.name;
			return (
				a?.name.toLowerCase() === name.toLowerCase() &&
				a.kind === p.kind.replace(' ', '') &&
				a.scope === p.scope
			);
		});
	if (!matches)
		throw new InvalidVbaOutput('the generated VBA declares different procedures than planned');
}
