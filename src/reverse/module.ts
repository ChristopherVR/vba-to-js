// One TypeScript file as one VBA module. The imports say what names mean (the helpers module is
// VBA's library, `./host` the host object, `./Other` another module); the header comes from the
// `// @vba` pragmas the translator kept (or is made for a hand-written file); then each top-level
// declaration in order: variables and constants, enums, interfaces (user-defined types), the
// class of a class module, and functions. What the translator added for TypeScript's sake (a
// record's `newX()` factory, a `let_X` setter, host type aliases) is left out. A class or method
// interface split out of a file is a module of its own (`info.only`); a hand-written file's
// declarations are put in VBA's order and initialised (module-init.ts). The procedures a
// substitute adds (a closure's body) follow the declaration that needed them.
import type * as B from '@babel/types';
import { vbaIdentifier } from './own-names';
import { ClassWriter } from './classes';
import { ModuleInit } from './module-init';
import { moduleScope } from './module-scope';
import { ProcedureContext, type ModuleContext, type ProcedureKind } from './context';
import { readImports, writeHeader } from './module-header';
import { isSynthetic, translatorStatics, valueNames } from './module-scan';
import { recordFactory } from './record-factory';
import { declarationOf } from './program-info';
import { functionKind, type ProcedureSpec, type StaticLocal } from './procedure-spec';
import { ProcedureWriter } from './procedures';
import { setsUpHelpers } from './lifetimes';
import { StatementWriter } from './statements';
import { declare, isConstant, declaredType } from './variables';

const lower = (s: string): string => s.toLowerCase();

/** The Property procedure each accessor prefix stands for. */
const PROPERTY_KINDS: Readonly<Record<string, string>> = {
	get: 'Property Get',
	let: 'Property Let',
	set: 'Property Set',
};

export class ModuleWriter {
	/** The pseudo-procedure module-level expressions are written in. */
	private readonly top: ProcedureContext;
	private readonly st: StatementWriter;

	constructor(private readonly ctx: ModuleContext) {
		this.top = new ProcedureContext(ctx, 'Sub', ctx.info.name);
		this.st = new StatementWriter(this.top);
		this.init = new ModuleInit(ctx, this.st);
	}

	private readonly init: ModuleInit;

	write(): void {
		const info = this.ctx.info;
		const all = info.source.program?.body ?? [];
		readImports(this.ctx, all);
		this.readHome();
		const body = all.filter((s) => !setsUpHelpers(s, this.ctx));
		writeHeader(this.ctx);
		if (info.only) {
			const s = body.find((x) => declarationOf(x) === info.only) as B.Statement;
			if (info.only.type === 'ClassDeclaration')
				new ClassWriter(this.ctx, this.st).write(s, info.only);
			else new ClassWriter(this.ctx, this.st).interfaceModule(s, info.only);
			this.drain();
			for (const c of this.ctx.comments.rest()) this.st.comment(c);
			return;
		}
		const scope = moduleScope(this.ctx, body);
		this.globals(scope ? body.filter((s) => s !== scope) : body);
		this.init.prepare(body);
		const statics = translatorStatics(this.ctx.handwritten ? [] : body);
		const own = body.filter((s) => !info.split.has(declarationOf(s)));
		const early = this.init.early(own, (s, moved) => this.declaration(s, [], moved));
		for (const s of body) {
			if (s === scope || s.type === 'ImportDeclaration' || statics.hidden.has(s) || early.has(s)) {
				this.skip(s);
				continue;
			}
			const d = declarationOf(s);
			if (info.split.has(d)) {
				if (d.type === 'ClassDeclaration')
					this.ctx.substitute(
						s,
						`A VBA class is a module of its own: ${d.id?.name ?? 'the class'} is written as a class module beside this one`,
					);
				this.skip(s);
				continue;
			}
			this.declaration(s, statics.of.get(s) ?? []);
			this.drain();
		}
		this.init.finish();
		this.drain();
		for (const c of this.ctx.comments.rest()) this.st.comment(c);
	}

	/** A class of a hand-written file names the file's variables and functions as an import would. */
	private readHome(): void {
		const { info, program, imported } = this.ctx;
		const home = program.uses.homeOf(info);
		if (!home) return;
		for (const s of info.source.program?.body ?? []) {
			const d = declarationOf(s);
			const names =
				d.type === 'VariableDeclaration'
					? d.declarations.flatMap((v) => (v.id.type === 'Identifier' ? [v.id.name] : []))
					: d.type === 'FunctionDeclaration' && d.id
						? [d.id.name]
						: [];
			for (const name of names) imported.set(name, { module: home.name, name });
		}
	}

	/** Writes the procedures the substitutes asked for (and those they ask for in turn). */
	private drain(): void {
		let wrote = false;
		for (let guard = 0; this.ctx.pending.length > 0 && guard < 100_000; guard++) {
			const next = this.ctx.pending.shift() as ProcedureSpec;
			this.ctx.writer.blank();
			new ProcedureWriter(this.ctx).write(next);
			wrote = true;
		}
		// The next declaration starts after a blank line, as the procedures above do.
		if (wrote) this.ctx.writer.blank();
	}

	private skip(s: B.Node): void {
		this.st.lead(s);
		this.ctx.comments.reached(s.loc?.end.line ?? 0);
	}

	/** Registers module-level variables first: functions above them may use them. */
	private globals(body: readonly B.Statement[]): void {
		for (const s of body) {
			const d = declarationOf(s);
			if (d.type !== 'VariableDeclaration') continue;
			for (const v of d.declarations) {
				if (v.id.type !== 'Identifier') continue;
				// A hand-written variable without a type has the type of its value.
				const inferred =
					this.ctx.handwritten && !v.id.typeAnnotation && v.init
						? declaredType(v, this.st.x)
						: null;
				const type = inferred ?? this.ctx.info.variables.get(lower(v.id.name));
				if (type)
					this.ctx.globals.set(lower(v.id.name), {
						vbaName: vbaIdentifier(v.id.name),
						type,
						ref: type.ref,
						// `const xs = []` is a variable that the initialiser of the module sets.
						constant:
							d.kind === 'const' &&
							(!this.ctx.handwritten || (!!v.init && isConstant(v.init, this.st.x))),
					});
			}
		}
	}

	private declaration(s: B.Statement, statics: readonly StaticLocal[], moved = false): void {
		// `export { Worksheet_Change };` lets a host call handlers that VBA has as Private.
		if (s.type === 'ExportNamedDeclaration' && !s.declaration && this.ctx.isDocument)
			return this.skip(s);
		const exported = s.type === 'ExportNamedDeclaration';
		const d = declarationOf(s);
		const visibility = exported || this.isPublic(d) ? 'Public' : 'Private';
		switch (d.type) {
			case 'FunctionDeclaration': {
				if (!d.id || isSynthetic(d, this.ctx.program)) return this.skip(s);
				this.st.lead(s);
				// `get_X`/`let_X`/`set_X` functions are a standard module's Property procedures.
				const property = /^(get|let|set)_(.+)$/.exec(d.id.name);
				new ProcedureWriter(this.ctx).write({
					node: d,
					kind: property
						? (PROPERTY_KINDS[property[1] as string] as ProcedureKind)
						: functionKind(d, this.ctx),
					name: vbaIdentifier(property ? (property[2] as string) : d.id.name),
					visibility,
					statics,
				});
				return;
			}
			case 'VariableDeclaration':
				return this.variables(s, d, visibility, moved);
			case 'TSEnumDeclaration':
				if (this.init.constantEnum(s, d, visibility)) return;
				return this.enumeration(s, d, visibility);
			case 'TSInterfaceDeclaration':
				if (this.ctx.handwritten) return this.dropType(s);
				return new ClassWriter(this.ctx, this.st).record(
					s,
					d,
					visibility,
					recordFactory(this.ctx.info.source.program?.body ?? [], d.id.name),
				);
			case 'ClassDeclaration':
				if (this.ctx.isClass) return new ClassWriter(this.ctx, this.st).write(s, d);
				// A VBA class is a module of its own.
				this.st.lead(s);
				this.ctx.unsupported(
					s,
					`Class ${d.id?.name ?? ''} shares its file with other declarations: put each class in a file of its own`,
				);
				this.ctx.comments.reached(s.loc?.end.line ?? 0);
				return;
			case 'TSTypeAliasDeclaration':
				if (this.ctx.handwritten) return this.dropType(s);
				return this.skip(s);
			case 'EmptyStatement':
			case 'TSDeclareFunction':
				return this.skip(s);
			default:
				this.st.lead(s);
				this.ctx.unsupported(s, `A top-level ${d.type} has no VBA equivalent`);
				this.ctx.comments.reached(s.loc?.end.line ?? 0);
		}
	}

	/** An interface of fields or a type alias in a hand-written file: only the types used it. */
	/** Names of the file used other than as a callee, once asked for. */
	private values: Set<string> | null = null;

	private dropType(s: B.Statement): void {
		this.ctx.substitute(
			s,
			'This type is left out: VBA has no type declarations for it, and the values of an object type are Dictionaries',
		);
		this.skip(s);
	}

	/**
	 * A hand-written function the module's own class modules or function values call: `Public`,
	 * since a `Private` procedure is out of their reach.
	 */
	private isPublic(d: B.Statement): boolean {
		// (No parameter of a Public procedure can be of a Private Enum, nor a member of a class.)
		if (d.type === 'TSEnumDeclaration') return this.ctx.handwritten;
		if (d.type !== 'FunctionDeclaration' || !d.id || !this.ctx.handwritten) return false;
		return (
			this.ctx.info.split.size > 0 ||
			(this.values ??= valueNames(this.ctx.info.source.program)).has(d.id.name)
		);
	}

	private variables(
		s: B.Statement,
		d: B.VariableDeclaration,
		visibility: string,
		moved: boolean,
	): void {
		const lines: string[] = [];
		const { info, program } = this.ctx;
		const used = d.declarations.some(
			(v) => v.id.type === 'Identifier' && program.uses.isUsed(info, v.id.name),
		);
		if (used) visibility = 'Public';
		for (const v of d.declarations) {
			if (v.id.type !== 'Identifier') {
				this.ctx.unsupported(
					v,
					'Destructuring at module level has no VBA form (module variables have no initial values): declare each variable',
				);
				continue;
			}
			const constants = this.init.constants(v, visibility);
			if (constants) {
				lines.push(...constants);
				continue;
			}
			// `const X = declared('X')`: the Declare line is the pragma before it.
			if (
				v.init?.type === 'CallExpression' &&
				this.st.x.calls.helperName(v.init.callee) === 'declared'
			)
				continue;
			const isConst = d.kind === 'const' && !!v.init && isConstant(v.init, this.st.x);
			const later = this.init.procedure !== null;
			const r = declare(visibility, v, isConst, this.st.x, this.top, undefined, later);
			lines.push(r.text);
			if ((r.assign || r.redim) && this.init.procedure && v.init) {
				this.init.add(
					this.st.x.name(v.id.name),
					v.init,
					this.top.lookup(v.id.name)?.type ?? null,
					v,
				);
			} else if (r.assign || r.redim) {
				this.ctx.unsupported(
					v,
					'A module variable cannot have an initial value in VBA; set it in a procedure',
				);
			}
		}
		if (moved) for (const l of lines) this.ctx.writer.line(l);
		else this.st.line(s, ...lines);
	}

	private enumeration(s: B.Statement, d: B.TSEnumDeclaration, visibility: string): void {
		this.st.lead(s);
		const w = this.ctx.writer;
		w.line(`${visibility} Enum ${vbaIdentifier(d.id.name)}`);
		this.st.heading(d.loc?.start.line, d.members[0]);
		this.ctx.comments.reached(d.loc?.start.line ?? 0);
		w.nested(() => {
			this.st.x.sub.bits.inEnum = true;
			for (const m of d.members) {
				const name = this.ctx.name(m.id.type === 'Identifier' ? m.id.name : m.id.value, m.id);
				this.st.line(m, m.initializer ? `${name} = ${this.st.x.text(m.initializer)}` : name);
			}
			this.st.x.sub.bits.inEnum = false;
			this.st.close(d.loc?.end.line ?? 0);
		});
		w.line('End Enum');
		this.st.beside(d.loc?.end.line);
	}
}
