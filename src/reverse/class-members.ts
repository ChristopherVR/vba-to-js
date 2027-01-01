// What a hand-written class needs beyond the translator's shapes:
// - a field's initial value is set in `Class_Initialize` (VBA fields have none);
// - a constructor with parameters is a `Public Sub Init(...)` (VBA's `New` takes no arguments),
//   and `new C(a, b)` is the support module's factory `TsSupport.NewC(a, b)`, which makes the
//   object and calls `Init`; a parameter property (`constructor(private x: number)`) is a field
//   the constructor sets;
// - an interface with methods is a class module of empty procedures that classes `Implements`.
import type * as B from '@babel/types';
import { vbaIdentifier } from './own-names';
import type { ModuleContext } from './context';
import { declared, interfaceMethod, propertyType } from './interface-members';
import { ProcedureWriter } from './procedures';
import { annotated, arraySuffix } from './params';
import type { StatementWriter } from './statements';
import { VARIANT, type VbaType } from './types';

export class ClassSubstitutes {
	constructor(
		private readonly ctx: ModuleContext,
		private readonly st: StatementWriter,
	) {}

	/** Records a field's initial value for Class_Initialize; returns whether it took it. */
	fieldValue(m: B.ClassProperty, name: string, t: VbaType): boolean {
		const v = m.value;
		if (!this.ctx.handwritten || !v) return false;
		this.ctx.fieldInits.push({ target: vbaIdentifier(name), value: v, type: t });
		this.ctx.substitute(m, 'A field cannot have an initial value in VBA: Class_Initialize sets it');
		return true;
	}

	/** The fields a constructor's parameter properties declare. */
	parameterFields(d: B.ClassDeclaration): void {
		const ctor = d.body.body.find(
			(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
		);
		for (const p of ctor?.params ?? []) {
			if (p.type !== 'TSParameterProperty') continue;
			const id = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
			if (id.type !== 'Identifier') continue;
			const own = this.ctx.info.cls?.members.get(id.name.toLowerCase())?.type;
			// `constructor(readonly note?: string)`: the field can be undefined.
			const isOpen = this.ctx.handwritten && id.optional && own?.missing && !own.object;
			const t = isOpen ? { ...VARIANT, missing: true } : annotated(id, this.ctx);
			const visibility = /^pr/.test(p.accessibility ?? '') ? 'Private' : 'Public';
			this.ctx.globals.set(id.name.toLowerCase(), {
				vbaName: vbaIdentifier(id.name),
				type: t,
				ref: false,
			});
			this.ctx.writer.line(`${visibility} ${vbaIdentifier(id.name)}${arraySuffix(t)} As ${t.name}`);
			this.ctx.substitute(p, 'A parameter property is a field, set by the constructor');
		}
	}

	/** Writes the constructor: Class_Initialize, or `Init` when it takes parameters. */
	constructorMethod(m: B.ClassMethod, className: string): void {
		const writer = new ProcedureWriter(this.ctx);
		const props = m.params.filter(
			(p): p is B.TSParameterProperty => p.type === 'TSParameterProperty',
		);
		const parameterised = m.params.length > 0;
		if (parameterised) {
			const init = this.ctx.generated.initName(className);
			this.ctx.substitute(
				m,
				`VBA's New takes no arguments: the constructor is ${init}, and new ${className}(...) is a support function that makes the object and calls it`,
			);
			this.initialize();
			writer.write({
				node: m,
				kind: 'Sub',
				name: init,
				visibility: 'Public',
				statics: [],
				prologue: (st) => this.parameterProperties(props, st),
			});
			return;
		}
		writer.write({
			node: m,
			kind: 'Sub',
			name: 'Class_Initialize',
			visibility: 'Private',
			statics: [],
			prologue: (st) => this.writeFieldValues(st),
		});
	}

	/** `this.x = x` for each parameter property (the parameter has a name of its own in VBA). */
	private parameterProperties(props: readonly B.TSParameterProperty[], st: StatementWriter): void {
		for (const p of props) {
			const id = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
			if (id.type !== 'Identifier') continue;
			const param = st.proc.lookup(id.name);
			if (!param) continue;
			const value = st.x.alias(param.vbaName, param.type);
			// `c: string = 'E'`: the parameter is a Variant then, the field a String.
			const field = this.ctx.info.cls?.members.get(id.name.toLowerCase())?.type;
			const held = field?.object && !field.list && !field.array && !field.missing;
			if (held && param.type && !param.type.object) {
				// `up?: Node`: the parameter is a Variant, the field an object.
				const object = this.ctx.generated.support.call('ObjectOf');
				st.emit(`Set ${vbaIdentifier(id.name)} = ${object}(${param.vbaName})`);
				continue;
			}
			const plain = field && !field.object && !field.missing && field.name !== 'Variant';
			st.emit(st.x.store(vbaIdentifier(id.name), value, param.vbaName, plain ? field : param.type));
		}
	}

	/** The field values, in a procedure that sets them. */
	private writeFieldValues(st: StatementWriter): void {
		for (const f of this.ctx.fieldInits)
			st.emit(st.x.store(f.target, f.value, st.x.text(f.value), f.type));
		this.ctx.fieldInits.length = 0;
		st.flush();
	}

	/** A Class_Initialize of the field values alone (no constructor, or one with parameters). */
	initialize(): void {
		if (this.ctx.fieldInits.length === 0) return;
		const fake = {
			type: 'ClassMethod',
			kind: 'constructor',
			key: { type: 'Identifier', name: 'constructor' },
			params: [],
			body: { type: 'BlockStatement', body: [], directives: [] },
			loc: null,
		} as unknown as B.ClassMethod;
		this.ctx.writer.blank();
		new ProcedureWriter(this.ctx).write({
			node: fake,
			kind: 'Sub',
			name: 'Class_Initialize',
			visibility: 'Private',
			statics: [],
			prologue: (st) => this.writeFieldValues(st),
		});
	}

	/** An interface with methods as a class module: each method an empty procedure. */
	interfaceModule(s: B.Statement, d: B.TSInterfaceDeclaration): void {
		this.st.lead(s);
		this.ctx.substitute(
			d,
			'An interface with methods is a class module of empty procedures that classes Implements',
		);
		const w = this.ctx.writer;
		// (VBA has the variables of a module before its procedures.)
		const isField = (m: B.TSTypeElement): boolean => m.type === 'TSPropertySignature';
		const { body } = d.body;
		const ordered = [...body.filter(isField), ...body.filter((m) => !isField(m))];
		const moved = ordered.some((m, i) => m !== body[i]);
		const above = new Map(
			moved ? body.map((m) => [m, this.ctx.comments.before(m.loc?.start.line ?? 0)]) : [],
		);
		for (const m of ordered) {
			if (moved) for (const c of above.get(m) ?? []) this.st.comment(c);
			else this.st.lead(m);
			if (m.type === 'TSPropertySignature' && m.key.type === 'Identifier') {
				const { name } = propertyType(m, this.ctx);
				w.line(`Public ${vbaIdentifier(m.key.name)} As ${name}`);
			} else if (m.type === 'TSMethodSignature' && m.key.type === 'Identifier') {
				const { params, result } = interfaceMethod(m, this.ctx);
				const list = params.map(declared).join(', ');
				const kind = result ? 'Function' : 'Sub';
				const name = vbaIdentifier(m.key.name);
				this.ctx.procedures.push({ name, kind, scope: 'Public' });
				w.line(`Public ${kind} ${name}(${list})${result ? ` As ${result.name}` : ''}`);
				w.line(`End ${kind}`);
			} else this.ctx.unsupported(m, 'Only fields and methods of an interface have a VBA form');
			this.ctx.comments.reached(m.loc?.end.line ?? 0);
		}
		this.st.close(d.loc?.end.line ?? 0);
	}
}
