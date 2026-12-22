// A function, method or accessor as a VBA procedure. The signature: `Sub` or `Function` (a
// return type, or a `return` of a value), `Property Get/Let/Set` for accessors and
// `get_X`/`let_X`/`set_X` methods; parameters are written by `ParameterWriter`. The body: the
// translator's `result` variable is the function name again, hoisted statics are `Static`
// locals, nested functions called only as statements are GoSub targets written after the
// procedure's own statements (other nested functions are closures), and `On Error GoTo`
// handlers follow them. A closure's body is written by the same writer, with the extra
// parameters and bindings its spec gives.
import type * as B from '@babel/types';
import { STATIC_PROCEDURE, vbaIdentifier } from '../bridge/names';
import { shortType } from './declaration-style';
import { ProcedureContext, type ModuleContext } from './context';
import { bodyOf, isGoSubTarget, visitAll } from './function-shape';
import { hasMachine, MachineWriter, unwrapMachineCleanup } from './machine';
import { annotated, arraySuffix, ParameterWriter } from './params';
import {
	resultTypeOf,
	returnedValue,
	type ProcedureSpec,
	type StaticLocal,
} from './procedure-spec';
import { StatementWriter } from './statements';
import { readShadows } from './shadows';
import { VARIANT } from './types';
import { declare } from './variables';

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
				'A generator has no VBA form (VBA cannot suspend a procedure): return an array or Collection of the values instead',
			);
		spec.bind?.(proc);
		const params = new ParameterWriter(this.ctx, proc, st);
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
		this.ctx.comments.reached(
			node.body.type === 'BlockStatement' ? (node.body.loc?.start.line ?? 0) : 0,
		);

		let body = params.dropOptionalSetup(unwrapLocalCleanup(bodyOf(node), this.ctx));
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
		body = this.resultVariable(body, proc);
		if (hasMachine(body)) st.machine = new MachineWriter(st, body);

		w.nested(() => {
			for (const local of spec.statics) this.staticLocal(local, spec, st, isStatic);
			const init = this.ctx.moduleInit;
			if (init && spec.name !== init.sub) st.emit(`If Not ${init.flag} Then ${init.sub}`);
			for (const s of params.setup) s(st);
			spec.prologue?.(st);
			st.flush();
			st.x.sub.lambdas.procedureStart(node, st);
			// subroutines() writes one unconditional exit before the labels. A final
			// return in the main body may therefore fall through to that exit.
			st.list(body, proc.handlers.length === 0);
			if (nested.length === 0) st.errors.writeHandlers();
		});
		if (nested.length > 0) this.subroutines(nested, proc, st);
		if (node.body.type === 'BlockStatement') st.close(node.body.loc?.end.line ?? 0);
		// A formatter may have moved a marker into a trailing comment. Never
		// drop the storage declaration, even when its marker was not consumed.
		if (st.nestedStatics.size)
			w.nested(() => {
				for (const line of st.nestedStatics.values()) w.line(line);
			});
		w.line(`End ${proc.exitKeyword}`);
		this.ctx.comments.reached(node.loc?.end.line ?? 0);
	}

	/**
	 * The translator's result variable: a `let r` that every `return` gives back (and the last
	 * statement returns). Its declaration goes; `r` is the function name again.
	 */
	private resultVariable(body: B.Statement[], proc: ProcedureContext): B.Statement[] {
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

/** Restore procedure scope only for the generated finalizer over declared locals. */
function unwrapLocalCleanup(body: B.Statement[], ctx: ModuleContext): B.Statement[] {
	const last = body.at(-1);
	if (last?.type !== 'TryStatement' || last.handler || last.finalizer?.body.length !== 1)
		return body;
	const stmt = last.finalizer.body[0];
	if (stmt?.type !== 'ExpressionStatement' || stmt.expression.type !== 'CallExpression')
		return body;
	const { callee, arguments: args } = stmt.expression;
	if (callee.type === 'Identifier' && ctx.helpers.get(callee.name) === 'finishObjects') {
		const start = body.at(-2);
		if (
			start?.type !== 'ExpressionStatement' ||
			start.expression.type !== 'CallExpression' ||
			start.expression.callee.type !== 'Identifier' ||
			ctx.helpers.get(start.expression.callee.name) !== 'beginObjects'
		)
			return body;
		// These statements model implicit VBA lifetime boundaries. Keep the code
		// between them, including labels, the original With block, a handler and GoSub targets.
		visitAll(last.block, (node) => {
			if (node.type !== 'BlockStatement' && node.type !== 'SwitchCase') return;
			const statements = node.type === 'BlockStatement' ? node.body : node.consequent;
			for (let i = statements.length - 1; i >= 0; i--) {
				const line = statements[i];
				if (line?.type !== 'ExpressionStatement' || line.expression.type !== 'CallExpression')
					continue;
				const fn = line.expression.callee;
				if (fn.type !== 'Identifier') continue;
				const name = ctx.helpers.get(fn.name);
				if (name === 'syncObjects' || name === 'withSubject') statements.splice(i, 1);
			}
		});
		return [...body.slice(0, -2), ...last.block.body];
	}
	if (
		callee.type !== 'Identifier' ||
		ctx.helpers.get(callee.name) !== 'releaseLocals' ||
		!args.length
	)
		return body;
	const prefix = body.slice(0, -1);
	const locals = new Set(
		prefix.flatMap((s) =>
			s.type === 'VariableDeclaration'
				? s.declarations.flatMap((v) => (v.id.type === 'Identifier' ? [v.id.name] : []))
				: [],
		),
	);
	if (!args.every((arg) => arg.type === 'Identifier' && locals.has(arg.name))) return body;
	return [...prefix, ...last.block.body];
}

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
