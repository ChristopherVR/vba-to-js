// Lowers what a debugger's user typed, bound in a paused procedure's scope, to a program of its
// own: one async function whose parameters are what the text names. Variables arrive as references
// (their storage is inside the running code), everything else (procedures, classes, constants,
// `Me`, With subjects) as the identifier the procedure itself uses.
import type { AssignmentStatement } from 'vba-interpreter/lang';
import { constStmt, functionStmt, letStmt, returnStmt, rt } from '../ir/build';
import type { JsId, JsProgram, JsStmt } from '../ir/nodes';
import { ProcContext, type ProgramContext } from './context';
import type { DebugScope } from './debug';
import { AWAIT_SLOT, GUARD } from './internal';
import { Lowering } from './lowering';
import { AssignmentLowerer } from './stmt/assign';

/** Where the debugger finds an argument: in the paused frame, or in the program (`$.dbgDef`). */
export interface WatchArgument {
	readonly from: 'frameRef' | 'frameValue' | 'programRef' | 'programValue';
	readonly index: number;
}

export interface LoweredWatch {
	readonly program: JsProgram;
	readonly args: readonly WatchArgument[];
}

const positions = (ids: readonly JsId[]): ReadonlyMap<string, number> =>
	new Map(ids.map((id, i) => [id.name, i]));

export class WatchLowerer {
	private readonly values: ReadonlyMap<string, number>;
	private readonly variables: ReadonlyMap<string, number>;

	/** `values` and `variables`: the program's own, in the order `$.dbgDef` gives them. */
	constructor(
		private readonly program: ProgramContext,
		private readonly scopes: readonly DebugScope[],
		values: readonly JsId[],
		variables: readonly JsId[],
	) {
		this.values = positions(values);
		this.variables = positions(variables);
	}

	/** The scope of frame table entry `procedure`. */
	scope(procedure: number): DebugScope {
		return this.scopes[procedure] as DebugScope;
	}

	lower(procedure: number, s: AssignmentStatement, kind: 'value' | 'assign'): LoweredWatch {
		const scope = this.scope(procedure);
		const { module, proc } = scope.ctx;
		const ctx = new ProcContext(this.program, module, proc, scope.ctx);
		const L = new Lowering(ctx);
		const code =
			kind === 'value' ? [returnStmt(L.value(s.value))] : new AssignmentLowerer(L).lower(s);
		const { params, args } = this.arguments(scope, code);
		const id = ctx.names.mint('proc', 'watch');
		const body = [...ctx.temps, AWAIT_SLOT].map((t): JsStmt => letStmt(t));
		return {
			args,
			program: {
				body: [
					constStmt(GUARD, rt('guard')),
					functionStmt({ id, params, rest: null, async: true, body: [...body, ...code] }),
					returnStmt(id),
				],
			},
		};
	}

	/** The identifiers `code` takes from the procedure and the program. */
	private arguments(scope: DebugScope, code: readonly JsStmt[]) {
		const places: [WatchArgument['from'], ReadonlyMap<string, number>][] = [
			['frameValue', positions(scope.values)],
			['frameRef', positions(scope.refs)],
			['programValue', this.values],
			['programRef', this.variables],
		];
		const params: JsId[] = [];
		const args: WatchArgument[] = [];
		for (const id of identifiers(code)) {
			for (const [from, at] of places) {
				const index = at.get(id.name);
				if (index === undefined) continue;
				params.push(id);
				args.push({ from, index });
				break;
			}
		}
		return { params, args };
	}
}

/** Every identifier in a piece of IR, once each. */
function identifiers(code: readonly JsStmt[]): Iterable<JsId> {
	const found = new Map<string, JsId>();
	const stack: unknown[] = [...code];
	while (stack.length > 0) {
		const node = stack.pop();
		if (Array.isArray(node)) stack.push(...(node as unknown[]));
		else if (node !== null && typeof node === 'object') {
			const id = node as Partial<JsId>;
			if (id.k === 'id') found.set(id.name as string, id as JsId);
			else stack.push(...Object.values(node));
		}
	}
	return found.values();
}
