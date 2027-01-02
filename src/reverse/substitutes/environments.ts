// The environments of closures, for the procedure being written: the procedure (or a loop turn,
// or a call of a function written in place) makes its environment object, a captured variable's
// declaration stores into its field, and every use of it reads the field. A hoisted function body
// reaches the environments around it through its environment parameter and `.Parent`.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import type { LambdaSite } from '../lambda-site';
import type { TurnHooks } from '../loops';
import type { StatementWriter } from '../statements';
import { VARIANT, heldArray } from '../types';
import { find } from '../desugar/rewrite';
import { bare } from './bare';
import { patternIds, type Binding, type CaptureAnalysis, type Owner } from './capture';

export class Environments {
	/** The function being written, and the analysis that covers it. */
	private current: B.Node | null = null;
	private covering: CaptureAnalysis | null = null;
	/** The environment parameter of a hoisted function body. */
	private envParam: string | null = null;
	/** The VBA variable holding each live environment of this procedure. */
	private readonly envLocals = new Map<Owner, string>();

	constructor(
		private readonly x: ExpressionWriter,
		private readonly site: () => LambdaSite,
	) {}

	private get ctx() {
		return this.x.ctx;
	}

	/** The function being written, when it has function values to resolve. */
	get fn(): B.Node | null {
		return this.current;
	}

	/** The capture analysis of the function being written. */
	get analysis(): CaptureAnalysis | null {
		return this.covering;
	}

	/** Remembers the live environments; the function given back returns to them. */
	mark(): () => void {
		const locals = [...this.envLocals];
		return () => {
			this.envLocals.clear();
			for (const [owner, name] of locals) this.envLocals.set(owner, name);
		};
	}

	/** Starts a procedure that has function values: its analysis and environment parameter. */
	begin(fn: B.Node, analysis: CaptureAnalysis, envParam: string | null): void {
		this.current = fn;
		this.covering = analysis;
		this.envParam = envParam;
		if (envParam) this.x.proc.names.reserve(envParam);
	}

	/** Makes an owner's environment (if it has one) and moves its header bindings into it. */
	startOwner(
		owner: Owner,
		st: StatementWriter,
		header: readonly B.Identifier[],
	): (() => void) | null {
		const a = this.covering;
		if (!a?.fields.has(owner)) return null;
		const cls = this.site().envClass(owner, a);
		let local = this.envLocals.get(owner);
		if (!local) {
			local = this.x.proc.names.fresh('env');
			this.envLocals.set(owner, local);
			st.emit(`Dim ${local} As ${cls.name}`);
		}
		st.emit(`Set ${local} = New ${cls.name}`);
		const parent = a.parent.get(owner);
		const parentText = parent ? this.envText(parent) : null;
		if (parentText) st.emit(`Set ${local}.Parent = ${parentText}`);
		const copied: { plain: string; path: string }[] = [];
		for (const id of header) {
			const b = a.declared.get(id);
			if (!b?.captured) continue;
			const v = this.x.proc.lookup(b.name);
			const plain = v?.vbaName ?? this.x.name(b.name);
			const path = `${local}.${cls.fields.get(b)}`;
			st.emit(this.x.store(path, id, plain, v?.type ?? null));
			if (v) b.type = v.type;
			this.x.proc.bind(b.name, { vbaName: path, type: v?.type ?? VARIANT, ref: false });
			copied.push({ plain, path });
		}
		return () => {
			for (const c of copied)
				st.emit(
					this.x.store(
						c.plain,
						{ type: 'Identifier', name: c.plain } as B.Identifier,
						c.path,
						null,
					),
				);
		};
	}

	/**
	 * What a loop (or a function written in place) does each turn: make its environment and copy
	 * the header's captured variables in; a `for` counter is copied back at the end of the turn.
	 */
	loopTurn(s: B.Node): TurnHooks {
		const a = this.covering;
		if (!a?.fields.has(s)) return {};
		const header = loopHeader(s);
		let end: (() => void) | null = null;
		return {
			start: () => {
				end = this.startOwner(s, this.x.st, header);
			},
			end: () => {
				if (s.type === 'ForStatement') end?.();
				this.envLocals.delete(s);
			},
		};
	}

	/** The VBA text of an owner's environment, from the function being written. */
	envText(owner: Owner): string | null {
		const a = this.covering;
		if (!a) return null;
		if (a.fnOf.get(owner) === this.current) return this.envLocals.get(owner) ?? null;
		let text = this.envParam;
		if (!text || !this.current) return null;
		let cur = a.parent.get(this.current) ?? null;
		for (let guard = 0; cur && cur !== owner && guard < 10_000; guard++) {
			cur = a.parent.get(cur) ?? null;
			text += '.Parent';
		}
		return cur === owner ? text : null;
	}

	/** The field of a captured binding, from the function being written (null: not live here). */
	path(b: Binding): string | null {
		if (!b.captured || !this.covering) return null;
		const env = this.envText(b.owner);
		if (!env) return null;
		const field = this.site().envClass(b.owner, this.covering).fields.get(b);
		return field ? `${env}.${field}` : null;
	}

	/** The field a declared name lives in, when a closure captures it. */
	capturedField(id: B.Identifier): string | null {
		const b = this.covering?.declared.get(id);
		return b?.captured ? this.path(b) : null;
	}

	/** A declaration of a captured variable: a store into its field. Returns whether it wrote it. */
	declaration(_s: B.VariableDeclaration, d: B.VariableDeclarator, lines: string[]): boolean {
		if (d.id.type !== 'Identifier') return false;
		const b = this.covering?.declared.get(d.id);
		if (!b?.captured) return false;
		const p = this.path(b);
		if (!p) return false;
		const annotation = d.id.typeAnnotation;
		const declared =
			annotation?.type === 'TSTypeAnnotation'
				? this.ctx.program.typeOf(annotation.typeAnnotation)
				: null;
		const isList = !declared && !!d.init && this.getsValues(b, d.init);
		const type = declared ?? (d.init && !isList ? this.x.kindOf(d.init) : null) ?? VARIANT;
		b.type = this.ctx.handwritten ? heldArray(type) : type;
		this.x.proc.bind(d.id.name, { vbaName: p, type: b.type, ref: false });
		if (d.init) lines.push(this.x.store(p, d.init, this.x.text(d.init), declared));
		// (`let last: Entry | undefined`: the field is a Variant, where a variable As Object is Nothing.)
		else if (this.ctx.handwritten && declared?.object && !declared.list && !declared.array)
			if (!declared.missing) lines.push(`Set ${p} = Nothing`);
		return true;
	}

	/** Whether a variable that begins as null gets something else than an object later: `list = []`. */
	private getsValues(b: Binding, init: B.Node): boolean {
		const references = this.covering?.references;
		if (!this.ctx.handwritten || !references || bare(init).type !== 'NullLiteral') return false;
		const stores = find(
			b.owner,
			(n): n is B.AssignmentExpression => n.type === 'AssignmentExpression',
		);
		return stores.some(({ left, right }) => {
			if (left.type !== 'Identifier' || references.get(left) !== b) return false;
			const at = bare(right);
			if (at.type === 'NullLiteral') return false;
			const t = at.type === 'LogicalExpression' ? this.x.kindOf(at.right) : this.x.kindOf(at);
			return !t?.object || !!t.list || !!t.array;
		});
	}

	/** A function written in place starts: its environment, with its parameters moved in. */
	inlineStart(fn: B.Node, params: readonly B.Identifier[]): (() => void) | null {
		return this.startOwner(fn, this.x.st, params);
	}
}

/** The header bindings of a loop: a `for`'s declared counters, a `for of`/`for in` variable. */
function loopHeader(s: B.Node): B.Identifier[] {
	if (s.type === 'ForStatement' && s.init?.type === 'VariableDeclaration' && s.init.kind !== 'var')
		return s.init.declarations.flatMap((d) => patternIds(d.id));
	if (
		(s.type === 'ForOfStatement' || s.type === 'ForInStatement') &&
		s.left.type === 'VariableDeclaration'
	)
		return s.left.declarations.flatMap((d) => patternIds(d.id));
	return [];
}
