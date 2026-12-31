// A function, method or accessor as a VBA procedure. The signature: `Sub` or `Function` (a
// return type, or a `return` of a value), `Property Get/Let/Set` for accessors and
// `get_X`/`let_X`/`set_X` methods; parameters are written by `ParameterWriter`. The body: the
// translator's `result` variable is the function name again, hoisted statics are `Static`
// locals, nested functions called only as statements are GoSub targets written after the
// procedure's own statements (other nested functions are closures), and `On Error GoTo`
// handlers follow them. A closure's body is written by the same writer, with the extra
// parameters and bindings its spec gives.
import type * as B from '@babel/types';
import { STATIC_PROCEDURE } from '../bridge/names';
import { vbaIdentifier } from './own-names';
import { shortType } from './declaration-style';
import { ProcedureContext, type ModuleContext } from './context';
import { bodyOf, isGoSubTarget, type FunctionLike } from './function-shape';
import { isValue } from './value-functions';
import { unwrapLifetimes } from './lifetimes';
import { MachineWriter } from './machine';
import { hasMachine, unwrapMachineCleanup } from './machine-shape';
import type { ExpressionWriter } from './expressions';
import { propertyRefs } from './property-refs';
import { annotated, arraySuffix, ParameterWriter, restoreValueParameter } from './params';
import {
	resultTypeOf,
	returnedValue,
	type ProcedureSpec,
	type StaticLocal,
} from './procedure-spec';
import { StatementWriter } from './statements';
import { readShadows } from './shadows';
import { isNumber } from './substitutes/numbers';
import { VARIANT } from './types';
import { declare, isDefault } from './variables';

/** What calls name a function; '' for a constructor and for a function without a name. */
function calledAs(node: FunctionLike): string {
	if (node.type === 'FunctionDeclaration') return node.id?.name ?? '';
	return node.type === 'ClassMethod' && node.kind === 'method' && node.key.type === 'Identifier'
		? node.key.name
		: '';
}

export class ProcedureWriter {
	constructor(private readonly ctx: ModuleContext) {}

	write(spec: ProcedureSpec): void {
		const { node, kind } = spec;
		const proc = new ProcedureContext(this.ctx, kind, spec.name);
		readShadows(proc, node);
		const st = new StatementWriter(proc);
		const ret = spec.resultType !== undefined ? spec.resultType : resultTypeOf(node, this.ctx);
		proc.resultType = ret;
		if (node.async)
			this.ctx.substitute(
				node,
				'An async function runs synchronously in VBA: each await waits for its value where it stands',
			);
		if (node.generator)
			this.ctx.unsupported(
				node,
				'A generator has no VBA form (VBA cannot suspend a procedure) where its body or its place cannot be written as a class: declare it as a function or a method, or return an array of the values',
			);
		spec.bind?.(proc);
		restoreValueParameter(node, this.ctx);
		const params = new ParameterWriter(
			this.ctx,
			proc,
			st,
			node.params,
			node.body,
			node.type === 'ClassMethod' && node.kind === 'constructor',
			isValue(node, this.ctx),
			calledAs(node),
			!this.ctx.handwritten && spec.kind.startsWith('Property')
				? propertyRefs(this.ctx, spec.name)
				: undefined,
		);
		const list = [...(spec.leading ?? []), ...node.params.map((p) => params.param(p))].join(', ');
		const isStatic =
			node.body.type === 'BlockStatement' &&
			node.body.directives?.some((d) => d.value.value === STATIC_PROCEDURE) === true;
		const suffix = proc.returnsValue && ret ? shortType(this.ctx, spec.name, ret) : undefined;
		const returns =
			proc.returnsValue && suffix === undefined
				? ` As ${(ret ?? VARIANT).name}${arraySuffix(ret ?? VARIANT)}`
				: '';
		const w = this.ctx.writer;
		this.ctx.procedures.push({ name: spec.name, kind, scope: spec.visibility || 'Public' });
		w.line(
			`${spec.visibility ? `${spec.visibility} ` : ''}${isStatic ? 'Static ' : ''}${kind} ${spec.name}${suffix ?? ''}(${list})${returns}`,
		);
		const opens = node.body.type === 'BlockStatement' ? node.body : null;
		if (opens) st.heading(opens.loc?.start.line, opens.body[0]);
		this.ctx.comments.reached(opens?.loc?.start.line ?? 0);

		let body = params.dropOptionalSetup(unwrapLifetimes(bodyOf(node), this.ctx));
		body = unwrapMachineCleanup(body, this.ctx);
		const nested = body.filter(
			(s): s is B.FunctionDeclaration => s.type === 'FunctionDeclaration' && isGoSubTarget(s, body),
		);
		for (const f of nested) {
			if (f.id) proc.subroutines.add(f.id.name);
			if (this.ctx.handwritten)
				this.ctx.substitute(
					f,
					"A nested function called only as a statement is a GoSub subroutine: it shares the procedure's variables, as the closure did",
				);
		}
		body = body.filter((s) => !nested.includes(s as B.FunctionDeclaration));
		body = this.resultVariable(body, proc, st.x);
		if (hasMachine(body)) st.machine = new MachineWriter(st, body);

		w.nested(() => {
			for (const local of spec.statics) this.staticLocal(local, spec, st, isStatic);
			const init = this.ctx.moduleInit;
			if (init && spec.name !== init.sub) st.emit(`If Not ${init.flag} Then ${init.sub}`);
			for (const home of this.ctx.program.uses.initialisersFor(this.ctx.info)) {
				const { flag, sub } = this.ctx.generated.initialiser(home.name);
				st.emit(`If Not ${home.name}.${flag} Then ${home.name}.${sub}`);
			}
			st.x.sub.lambdas.procedureOpens(node);
			for (const s of params.setup) s(st);
			spec.prologue?.(st);
			st.flush();
			st.x.sub.lambdas.procedureStart(node, st);
			// subroutines() writes one unconditional exit before the labels. A final
			// return in the main body may therefore fall through to that exit.
			st.list(body, proc.handlers.length === 0);
			if (nested.length === 0) st.errors.writeHandlers();
			if (nested.length === 0 && opens) st.close(opens.loc?.end.line ?? 0);
		});
		if (nested.length > 0) this.subroutines(nested, proc, st);
		if (opens) st.close(opens.loc?.end.line ?? 0);
		// A formatter may have moved a marker into a trailing comment. Never
		// drop the storage declaration, even when its marker was not consumed.
		if (st.nestedStatics.size)
			w.nested(() => {
				for (const line of st.nestedStatics.values()) w.line(line);
			});
		w.line(`End ${proc.exitKeyword}`);
		st.beside(node.loc?.end.line);
		this.ctx.comments.reached(node.loc?.end.line ?? 0);
	}

	/**
	 * The translator's result variable: a `let r` that every `return` gives back (and the last
	 * statement returns). Its declaration goes; `r` is the function name again.
	 */
	private resultVariable(
		body: B.Statement[],
		proc: ProcedureContext,
		x: ExpressionWriter,
	): B.Statement[] {
		if (!proc.returnsValue) return body;
		const last = body.at(-1);
		if (last?.type !== 'ReturnStatement') return body;
		const result = returnedValue(last, this.ctx);
		if (result?.type !== 'Identifier') return body;
		const name = result.name;
		// The translator's name for it; another variable returned at the end is an ordinary local.
		if (!/^result\d*$/.test(name)) return body;
		const index = body.findIndex(
			(s) =>
				s.type === 'VariableDeclaration' &&
				s.declarations.length === 1 &&
				s.declarations[0]?.id.type === 'Identifier' &&
				s.declarations[0].id.name === name,
		);
		if (index < 0 || !allReturn(body, name, this.ctx)) return body;
		// One that starts with a value (`const result = 4`) is a variable or constant of the program.
		const declaration = body[index] as B.VariableDeclaration;
		const isEmpty = this.ctx.handwritten
			? startsEmpty(declaration, proc)
			: isDefault(declaration.declarations[0]?.init, proc.resultType ?? VARIANT, x);
		if (!isEmpty) return body;
		proc.resultVar = name;
		proc.declare(name, { vbaName: proc.name, type: proc.resultType ?? VARIANT, ref: false });
		return body.filter((_, i) => i !== index);
	}

	/** `let Proc_x: Long = 0` before the function: `Static x As Long` inside it. */
	private staticLocal(
		local: StaticLocal,
		spec: ProcedureSpec,
		st: StatementWriter,
		isStatic: boolean,
	): void {
		const node = spec.node;
		const own =
			node.type === 'FunctionDeclaration'
				? (node.id?.name ?? '')
				: node.type === 'ClassMethod' && node.key.type === 'Identifier'
					? node.key.name
					: '';
		const vbaName = local.name.slice(own.length + 1);
		// Bounds and `As New` are in the initial value the hoisted variable has.
		const id = {
			type: 'Identifier',
			name: local.name,
			...(local.type && {
				typeAnnotation: { type: 'TSTypeAnnotation', typeAnnotation: local.type },
			}),
		} as B.Identifier;
		const declarator = { type: 'VariableDeclarator', id, init: local.init } as B.VariableDeclarator;
		const { x, proc } = st;
		const keyword = isStatic ? 'Dim' : 'Static';
		const line = declare(keyword, declarator, false, x, proc, vbaName).text;
		const declared = proc.lookup(local.name);
		if (declared) proc.declare(local.name, { ...declared, isStatic: true });
		const marker = ` ${STATIC_PROCEDURE} ${local.name}`;
		const loc = node.body.loc;
		if (
			loc &&
			this.ctx.info.comments.some(
				(c) =>
					c.type === 'CommentLine' &&
					c.value === marker &&
					c.loc &&
					c.loc.start.line > loc.start.line &&
					c.loc.end.line < loc.end.line,
			)
		) {
			st.nestedStatics.set(marker, line);
		} else this.ctx.writer.line(line);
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

export { annotated };

/** Whether every `return` of a body (outside nested functions) gives back `name`. */
function allReturn(body: readonly B.Statement[], name: string, ctx: ModuleContext): boolean {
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
			const result = returnedValue(node, ctx);
			if (result?.type !== 'Identifier' || result.name !== name) ok = false;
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

/** Whether a hand-written variable starts as the result of a VBA function does. */
function startsEmpty(s: B.VariableDeclaration, proc: ProcedureContext): boolean {
	const init = s.declarations[0]?.init;
	const type = proc.resultType;
	if (type?.array || type?.list || type?.object) return false;
	if (!init) return false;
	if (init.type === 'StringLiteral') return init.value === '' && type?.name === 'String';
	if (init.type === 'BooleanLiteral') return !init.value && type?.name === 'Boolean';
	return init.type === 'NumericLiteral' && init.value === 0 && !!type && isNumber(type.name);
}
