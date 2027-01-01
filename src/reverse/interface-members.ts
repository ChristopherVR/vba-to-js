// How a hand-written class implements an interface with methods. The class keeps its members Public
// under their own names, as TypeScript reads them through any type, and has for each member of the
// interface the Private procedure `Implements` asks for, which passes on to it. Those procedures are
// written from the interface's own declaration, as VBA wants the very same signature.
import type * as B from '@babel/types';
import { vbaIdentifier } from './own-names';
import { declarationOf } from './file-header';
import type { ModuleContext, ProcedureKind } from './context';
import { givesObject } from './loose-results';
import { annotated } from './params';
import { VARIANT, type VbaType } from './types';

export interface InterfaceParameter {
	readonly name: string;
	readonly type: VbaType;
	/** Whether a call may leave it out; it is a Variant then. */
	readonly optional: boolean;
	/** An array, which a method may change for the caller. */
	readonly list: boolean;
}

/** A parameter as the interface and the classes declare it. */
export const declared = (p: InterfaceParameter): string =>
	`${p.optional ? 'Optional ' : ''}${p.list ? 'ByRef' : 'ByVal'} ${p.name} As ${p.type.name}`;

/** A method of an interface as its module and the classes write it. */
export function interfaceMethod(
	m: B.TSMethodSignature,
	ctx: ModuleContext,
): { params: InterfaceParameter[]; result: VbaType | null } {
	const params = m.parameters.map((p) => {
		const id = p.type === 'Identifier' ? p : null;
		const t = id ? annotated(id, ctx) : VARIANT;
		return {
			name: id ? vbaIdentifier(id.name) : 'args',
			type: id?.optional ? VARIANT : plain(t),
			optional: !!id?.optional,
			list: !!t.list,
		};
	});
	const result = m.typeAnnotation ? ctx.program.typeOf(m.typeAnnotation.typeAnnotation) : null;
	return { params, result: result && plain(result) };
}

/** An array is a Variant in a hand-written module. */
const plain = (t: VbaType): VbaType =>
	t.array || t.list || (t.missing && !t.object) ? VARIANT : t;

/** Whether a variable of a type holds no object, but for what may be undefined: a Variant. */
const isPlain = (t: VbaType | null | undefined): boolean =>
	!!t && !t.object && !t.missing && !t.undef && t.name !== 'Variant' && !t.array && !t.list;

/** The type of a property of an interface: one that may be left out can be undefined. */
export function propertyType(m: B.TSPropertySignature, ctx: ModuleContext): VbaType {
	const said = m.typeAnnotation ? ctx.program.typeOf(m.typeAnnotation.typeAnnotation) : null;
	const t = plain(said ?? VARIANT);
	return m.optional && !t.object ? VARIANT : t;
}

function interfaceNamed(ctx: ModuleContext, name: string): B.TSInterfaceDeclaration | null {
	for (const { source } of ctx.program.files)
		for (const s of source.program?.body ?? []) {
			const d = declarationOf(s);
			if (d.type === 'TSInterfaceDeclaration' && d.id.name === name) return d;
		}
	return null;
}

export class InterfaceMembers {
	constructor(private readonly ctx: ModuleContext) {}

	/** The interfaces of the class that are class modules, each once. */
	implemented(): B.TSInterfaceDeclaration[] {
		return [...new Set(this.ctx.info.cls?.implements ?? [])].flatMap((name) => {
			const d = interfaceNamed(this.ctx, name);
			return d && this.ctx.program.classes.has(name.toLowerCase()) ? [d] : [];
		});
	}

	/** The Private procedures for the members of each interface. */
	write(): void {
		for (const d of this.implemented())
			for (const m of d.body.body) {
				if (m.type === 'TSMethodSignature' && m.key.type === 'Identifier') this.method(d, m);
				else if (m.type === 'TSPropertySignature' && m.key.type === 'Identifier')
					this.property(d, m.key.name, m);
			}
	}

	private method(d: B.TSInterfaceDeclaration, m: B.TSMethodSignature): void {
		const own = vbaIdentifier((m.key as B.Identifier).name);
		const name = `${d.id.name}_${(m.key as B.Identifier).name}`;
		const { params, result } = interfaceMethod(m, this.ctx);
		const list = params.map(declared).join(', ');
		const call = (given: readonly InterfaceParameter[]): string => {
			const args = given.map((p) => p.name).join(', ');
			if (!result) return `Me.${own}${args && ` ${args}`}`;
			return this.give(name, own, `Me.${own}(${args})`, result);
		};
		// What was left out stays so: a parameter `path As String = "$"` takes no missing argument.
		const body: string[] = [];
		params.forEach((p, i) => {
			if (!p.optional) return;
			body.push(`${body.length ? 'ElseIf' : 'If'} IsMissing(${p.name}) Then`);
			body.push(`    ${call(params.slice(0, i))}`);
		});
		if (body.length) body.push('Else', `    ${call(params)}`, 'End If');
		else body.push(call(params));
		if (result) this.procedure('Function', name, `(${list}) As ${result.name}`, body);
		else this.procedure('Sub', name, `(${list})`, body);
	}

	private property(d: B.TSInterfaceDeclaration, key: string, m: B.TSPropertySignature): void {
		const t = propertyType(m, this.ctx);
		const name = `${d.id.name}_${key}`;
		const own = `Me.${vbaIdentifier(key)}`;
		// Excel takes only ByRef for a Public variable of type Variant, and ByVal for other types.
		const given = `(${t.name === 'Variant' ? 'ByRef' : 'ByVal'} value As ${t.name})`;
		const member = this.ctx.info.cls?.members.get(key.toLowerCase());
		const fixed = member?.kind === 'property' && !member.setter;
		// (A list is stored without Set, an object with it: the class has a procedure for one of them.)
		const store = (text: string, other?: 'let' | 'set'): string[] =>
			fixed || (other && member?.setter === other && !member.takesAny) ? ['Err.Raise 383'] : [text];
		this.procedure('Property Get', name, `() As ${t.name}`, [this.give(name, key, own, t)]);
		const isObject = !!t.object && !t.array;
		if (!isObject) this.procedure('Property Let', name, given, store(`${own} = value`, 'set'));
		if (isObject || t.name === 'Variant')
			this.procedure(
				'Property Set',
				name,
				given,
				// `priority = 5` in the class is a Double, which holds no object.
				member?.kind === 'field' && isPlain(member.type)
					? ['Err.Raise 13']
					: store(`Set ${own} = value`, 'let'),
			);
	}

	/** The result of a procedure, stored with Set when it is an object. */
	private give(name: string, own: string, value: string, t: VbaType): string {
		if (t.object && !t.array) {
			// (`return this.rows.find(...)` without a type gives a Variant, Empty for nothing.)
			const isSure = givesObject(this.ctx.info.cls?.members.get(own.toLowerCase()));
			const object = isSure ? value : `${this.ctx.generated.support.call('ObjectOf')}(${value})`;
			return `Set ${name} = ${object}`;
		}
		if (t.name !== 'Variant') return `${name} = ${value}`;
		return `${this.ctx.generated.support.call('LetAny')} ${name}, ${value}`;
	}

	private procedure(kind: ProcedureKind, name: string, head: string, body: string[]): void {
		const w = this.ctx.writer;
		this.ctx.procedures.push({ name, kind, scope: 'Private' });
		w.line(`Private ${kind} ${name}${head}`);
		w.nested(() => body.forEach((line) => w.line(line)));
		w.line(`End ${kind.replace(/ .*/, '')}`);
	}
}
