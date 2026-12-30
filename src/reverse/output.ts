import { listProcedures, parseModule, type ProcedureInfo } from 'vba-interpreter/lang';
import type { ProcedureKind } from './context';
import type { ReversedModuleKind } from './options';
import { InvalidVbaOutput, type VbaWriter } from './writer';

export interface PlannedProcedure {
	readonly name: string;
	readonly kind: ProcedureKind;
	readonly scope: ProcedureInfo['scope'];
}

/** What a module declares and does, without where it says so. */
function meaning(code: string, basic: boolean): string {
	const { module, diagnostics } = parseModule(code, { basic });
	const members = JSON.stringify(module.members, (key, value: unknown) =>
		/span$/i.test(key) ? undefined : value,
	);
	return `${diagnostics.length} ${members}`;
}

/** With more `#If` blocks than this, one that does not hold makes comments of them all. */
const MAX_TRIED_BLOCKS = 100;

/**
 * The text of a module. The lines of a `#If` block are comments when the code between them is not
 * what is compiled: the project had constants of its own, the file was edited, or the code of the
 * block is in another place now.
 */
export function conditionalText(writer: VbaWriter, basic: boolean): string {
	const text = writer.text();
	const blocks = writer.conditionalBlocks();
	if (blocks.length === 0) return text;
	const all = blocks.flat();
	const settled = writer.text(all);
	try {
		const expected = meaning(settled, basic);
		const holds = (without: readonly number[]): boolean =>
			meaning(writer.text(without), basic) === expected;
		if (holds([])) return text;
		if (blocks.length > MAX_TRIED_BLOCKS) return settled;
		// A `#Const` changes nothing by itself, and the conditions after it need it.
		const constants = blocks.filter((b) => b.length === 1).flat();
		const out = blocks.filter((block) => {
			const live = new Set([...constants, ...block]);
			return !holds(all.filter((i) => !live.has(i)));
		});
		return holds(out.flat()) ? writer.text(out.flat()) : settled;
	} catch {
		return settled;
	}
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
