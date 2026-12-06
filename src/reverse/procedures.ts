// A function, method or accessor as a VBA procedure. The signature: `Sub` or `Function` (a
// return type), `Property Get/Let/Set` for accessors and `get_X`/`let_X`/`set_X` methods; a
// `Ref<T>` parameter is ByRef, any other ByVal; a default value makes it Optional, a rest
// parameter a ParamArray. The body: the translator's `result` variable is the function name
// again, hoisted statics are `Static` locals, nested functions are GoSub targets written after
// the procedure's own statements, and `On Error GoTo` handlers follow them.
import type * as B from '@babel/types';
import { vbaIdentifier } from '../bridge/names';
import { ProcedureContext, type ModuleContext, type ProcedureKind } from './context';
import { hasMachine, MachineWriter } from './machine';
import { StatementWriter } from './statements';
import { VARIANT, type VbaType } from './types';
import { isDefault } from './variables';

type FunctionNode = B.FunctionDeclaration | B.ClassMethod;

/** A static local the translator hoisted out of its procedure (`Proc_x`). */
export interface StaticLocal {
	/** The hoisted TypeScript name (`Tick_n`). */
	readonly name: string;
	readonly type: B.TSType | null;
}

/** What the module writer knows about a procedure before it is written. */
export interface ProcedureSpec {
	readonly node: FunctionNode;
	readonly kind: ProcedureKind;
	readonly name: string;
	/** `Public`, `Private`, or '' for none. */
	readonly visibility: string;
	/** Hoisted static locals: `let Proc_x` before a function, or a `Proc_x` field before a method. */
	readonly statics: readonly StaticLocal[];
}

/** The kind of procedure a function is, from its return type. */
export function functionKind(node: FunctionNode, ctx: ModuleContext): ProcedureKind {
	const ret =
		node.returnType?.type === 'TSTypeAnnotation'
			? ctx.program.typeOf(node.returnType.typeAnnotation)
			: null;
	return ret ? 'Function' : 'Sub';
}

/** The type a TypeScript parameter or return annotation declares. */
function annotated(
	n: { typeAnnotation?: B.TSTypeAnnotation | B.TypeAnnotation | B.Noop | null },
	ctx: ModuleContext,
): VbaType {
	const t = n.typeAnnotation;
	if (t?.type !== 'TSTypeAnnotation') return VARIANT;
	return ctx.program.typeOf(t.typeAnnotation) ?? VARIANT;
}

const arraySuffix = (t: VbaType): string => (t.array ? '()' : '');

export class ProcedureWriter {
	constructor(private readonly ctx: ModuleContext) {}

	write(spec: ProcedureSpec): void {
		const { node, kind } = spec;
		const proc = new ProcedureContext(this.ctx, kind, spec.name);
		const st = new StatementWriter(proc);
		const ret =
			node.returnType?.type === 'TSTypeAnnotation'
				? this.ctx.program.typeOf(node.returnType.typeAnnotation)
				: null;
		proc.resultType = ret;
		const params = node.params.map((p) => this.param(p, proc)).join(', ');
		const returns = proc.returnsValue
			? ` As ${(ret ?? VARIANT).name}${arraySuffix(ret ?? VARIANT)}`
			: '';
		const w = this.ctx.writer;
		w.line(
			`${spec.visibility ? `${spec.visibility} ` : ''}${kind} ${spec.name}(${params})${returns}`,
		);
		this.ctx.comments.reached(node.body.loc?.start.line ?? 0);

		let body = node.body.body;
		const nested = body.filter((s): s is B.FunctionDeclaration => s.type === 'FunctionDeclaration');
		for (const f of nested) if (f.id) proc.subroutines.add(f.id.name);
		body = body.filter((s) => s.type !== 'FunctionDeclaration');
		body = this.resultVariable(body, proc);
		if (hasMachine(body)) st.machine = new MachineWriter(st);

		w.nested(() => {
			for (const local of spec.statics) this.staticLocal(local, spec, proc);
			st.list(body, nested.length === 0 && proc.handlers.length === 0);
			if (nested.length === 0) st.errors.writeHandlers();
		});
		if (nested.length > 0) this.subroutines(nested, proc, st);
		st.close(node.body.loc?.end.line ?? 0);
		w.line(`End ${proc.exitKeyword}`);
		this.ctx.comments.reached(node.loc?.end.line ?? 0);
	}

	private param(p: B.Node, proc: ProcedureContext): string {
		let optional = false;
		let paramArray = false;
		let def = '';
		let node = p;
		if (node.type === 'TSParameterProperty') {
			this.ctx.unsupported(node, 'Parameter properties have no VBA equivalent');
			node = node.parameter;
		}
		if (node.type === 'AssignmentPattern') {
			optional = true;
			const x = new StatementWriter(proc).x;
			// A default that is the type's own initial value is VBA's default anyway.
			const t = node.left.type === 'Identifier' ? annotated(node.left, this.ctx) : VARIANT;
			if (!isDefault(node.right, t, x)) def = ` = ${x.text(node.right)}`;
			node = node.left;
		}
		if (node.type === 'RestElement') {
			paramArray = true;
			const t = annotated(node, this.ctx);
			const id = node.argument.type === 'Identifier' ? node.argument.name : 'args';
			proc.declare(id, { vbaName: vbaIdentifier(id), type: t, ref: false }, node.argument);
			return `ParamArray ${vbaIdentifier(id)}() As Variant`;
		}
		if (node.type !== 'Identifier') {
			this.ctx.unsupported(node, 'Destructured parameters have no VBA equivalent');
			return 'arg';
		}
		const t = annotated(node, this.ctx);
		if (node.optional) optional = true;
		proc.declare(node.name, { vbaName: vbaIdentifier(node.name), type: t, ref: t.ref }, node);
		// Arrays and user-defined types are always passed ByRef in VBA.
		const named = t.name.toLowerCase();
		const byRefOnly =
			t.array || (this.ctx.program.records.has(named) && !this.ctx.program.enums.has(named));
		const passing = byRefOnly ? '' : t.ref ? 'ByRef ' : 'ByVal ';
		const as = paramArray ? '' : ` As ${t.name}`;
		return `${optional ? 'Optional ' : ''}${passing}${vbaIdentifier(node.name)}${arraySuffix(t)}${as}${def}`;
	}

	/**
	 * The translator's result variable: a `let r` that every `return` gives back (and the last
	 * statement returns). Its declaration goes; `r` is the function name again.
	 */
	private resultVariable(body: B.Statement[], proc: ProcedureContext): B.Statement[] {
		if (!proc.returnsValue) return body;
		const last = body.at(-1);
		if (last?.type !== 'ReturnStatement' || last.argument?.type !== 'Identifier') return body;
		const name = last.argument.name;
		// The translator's name for it; another variable returned at the end is an ordinary local.
		if (!/^result\d*$/.test(name)) return body;
		const index = body.findIndex(
			(s) =>
				s.type === 'VariableDeclaration' &&
				s.declarations.length === 1 &&
				s.declarations[0]?.id.type === 'Identifier' &&
				s.declarations[0].id.name === name,
		);
		if (index < 0 || !allReturn(body, name)) return body;
		proc.resultVar = name;
		proc.declare(name, { vbaName: proc.name, type: proc.resultType ?? VARIANT, ref: false });
		return body.filter((_, i) => i !== index);
	}

	/** `let Proc_x: Long = 0` before the function: `Static x As Long` inside it. */
	private staticLocal(local: StaticLocal, spec: ProcedureSpec, proc: ProcedureContext): void {
		const node = spec.node;
		const own =
			node.type === 'FunctionDeclaration'
				? (node.id?.name ?? '')
				: node.key.type === 'Identifier'
					? node.key.name
					: '';
		const vbaName = local.name.slice(own.length + 1);
		const t = this.ctx.program.typeOf(local.type) ?? VARIANT;
		proc.declare(local.name, { vbaName, type: t, ref: false, isStatic: true });
		this.ctx.writer.line(`Static ${vbaName}${arraySuffix(t)} As ${t.name}`);
	}

	/** GoSub targets: `Exit Sub`, then each nested function as `Label:` ... `Return`. */
	private subroutines(
		nested: readonly B.FunctionDeclaration[],
		proc: ProcedureContext,
		st: StatementWriter,
	): void {
		const w = this.ctx.writer;
		w.nested(() => {
			if (proc.handlers.length === 0) w.line(`Exit ${proc.exitKeyword}`);
			st.errors.writeHandlers();
		});
		for (const f of nested) {
			st.lead(f);
			w.line(`${vbaIdentifier(f.id?.name ?? 'Label')}:`, true);
			this.ctx.comments.reached(f.body.loc?.start.line ?? 0);
			w.nested(() => {
				st.list(f.body.body, false, f.body.loc?.end.line);
				w.line('Return');
			});
		}
	}
}

/** Whether every `return` of a body (outside nested functions) gives back `name`. */
function allReturn(body: readonly B.Statement[], name: string): boolean {
	let ok = true;
	const visit = (n: unknown): void => {
		if (!ok || !n || typeof n !== 'object') return;
		if (Array.isArray(n)) return n.forEach(visit);
		const node = n as B.Node;
		if (!('type' in node)) return;
		if (
			node.type === 'FunctionDeclaration' ||
			node.type === 'ArrowFunctionExpression' ||
			node.type === 'FunctionExpression'
		)
			return;
		if (node.type === 'ReturnStatement') {
			if (node.argument?.type !== 'Identifier' || node.argument.name !== name) ok = false;
			return;
		}
		for (const [k, v] of Object.entries(node))
			if (
				k !== 'loc' &&
				k !== 'leadingComments' &&
				k !== 'trailingComments' &&
				k !== 'innerComments'
			)
				visit(v);
	};
	visit(body);
	return ok;
}
