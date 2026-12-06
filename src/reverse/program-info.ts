// What the reverse translator knows about the whole program before it writes any module: each
// file's module name and kind, and the names and types it declares (functions, variables,
// classes and their members, user-defined types, enums). Writing one module needs the others'
// (a call's result type, whether a name is a class, which members an interface has).
import type * as B from '@babel/types';
import { PRAGMA } from '../bridge/names';
import type { ReversedModuleKind } from './options';
import type { TsSource } from './source';
import { VARIANT, vbaTypeOf, type TypeNames, type VbaType } from './types';

export interface MemberInfo {
	readonly name: string;
	readonly kind: 'field' | 'method' | 'property' | 'event';
	readonly type: VbaType | null;
}

export interface ClassInfo {
	readonly name: string;
	/** Members by lower-case name; `get_X`/`let_X`/`set_X` methods are listed as property `X`. */
	readonly members: Map<string, MemberInfo>;
	readonly implements: readonly string[];
}

export interface ModuleInfo {
	readonly name: string;
	readonly kind: ReversedModuleKind;
	readonly source: TsSource;
	/** Top-level functions and variables by lower-case name, with their (result) types. */
	readonly functions: Map<string, VbaType | null>;
	readonly variables: Map<string, VbaType>;
	readonly cls: ClassInfo | null;
}

const lower = (s: string): string => s.toLowerCase();

/** The declaration a top-level statement holds (`export function f` is `function f`). */
export function declarationOf(s: B.Statement): B.Statement {
	if (s.type === 'ExportNamedDeclaration' && s.declaration) return s.declaration;
	return s;
}

/** The `Attribute VB_Name` and class header pragmas of a file. */
function header(source: TsSource): { name: string | null; isClass: boolean } {
	let name: string | null = null;
	let isClass = false;
	for (const c of source.comments) {
		const m = new RegExp(`^ ?${PRAGMA} (.*)$`).exec(c.value);
		if (!m) continue;
		const text = m[1] as string;
		const vbName = /^Attribute\s+VB_Name\s*=\s*"([^"]+)"/i.exec(text);
		if (vbName) name = vbName[1] as string;
		if (/^VERSION\s+[\d.]+\s+CLASS/i.test(text)) isClass = true;
	}
	return { name, isClass };
}

export class ProgramInfo implements TypeNames {
	/** Each file's module, in file order. */
	readonly files: ModuleInfo[] = [];
	/** The modules by lower-case name (the first file of a name, when two share one). */
	readonly modules = new Map<string, ModuleInfo>();
	readonly classes = new Map<string, ClassInfo>();
	/** User-defined types (interfaces) and enums by lower-case name. */
	readonly records = new Set<string>();
	readonly enums = new Map<string, readonly string[]>();
	/** How many enums declare each member name (a bare member is ambiguous past one). */
	readonly enumMembers = new Map<string, number>();
	private readonly classNames = new Set<string>();

	constructor(files: readonly { readonly fileName: string; readonly source: TsSource }[]) {
		// Pass 1: the names of classes, records and enums, which the types below depend on.
		for (const f of files) {
			for (const s of f.source.program?.body ?? []) {
				const d = declarationOf(s);
				if (d.type === 'ClassDeclaration' && d.id) this.classNames.add(lower(d.id.name));
				if (d.type === 'TSInterfaceDeclaration') this.records.add(lower(d.id.name));
				if (d.type === 'TSTypeAliasDeclaration') this.classNames.add(lower(d.id.name));
				if (d.type === 'TSEnumDeclaration') {
					this.records.add(lower(d.id.name));
					const members = d.members.map((m) =>
						m.id.type === 'Identifier' ? m.id.name : m.id.value,
					);
					this.enums.set(lower(d.id.name), members);
					for (const m of members)
						this.enumMembers.set(lower(m), (this.enumMembers.get(lower(m)) ?? 0) + 1);
				}
			}
		}
		// Pass 2: each module.
		for (const f of files) {
			const info = this.module(f.fileName, f.source);
			this.files.push(info);
			if (this.modules.has(lower(info.name))) continue;
			this.modules.set(lower(info.name), info);
			if (info.cls) this.classes.set(lower(info.cls.name), info.cls);
		}
	}

	isClass(name: string): boolean {
		return this.classNames.has(lower(name)) || !this.records.has(lower(name));
	}

	isRecordOrEnum(name: string): boolean {
		return this.records.has(lower(name));
	}

	/** The type of a TypeScript annotation (Variant when absent or unsupported). */
	typeOf(t: B.TSType | null | undefined): VbaType | null {
		return vbaTypeOf(t, this).type;
	}

	private module(fileName: string, source: TsSource): ModuleInfo {
		const head = header(source);
		const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');
		const name = head.name ?? base;
		const functions = new Map<string, VbaType | null>();
		const variables = new Map<string, VbaType>();
		let cls: ClassInfo | null = null;
		let others = false;
		for (const s of source.program?.body ?? []) {
			const d = declarationOf(s);
			if (d.type === 'FunctionDeclaration' && d.id) {
				functions.set(lower(d.id.name), this.returnType(d.returnType));
				others = true;
			} else if (d.type === 'VariableDeclaration') {
				for (const v of d.declarations) {
					if (v.id.type !== 'Identifier') continue;
					const t =
						v.id.typeAnnotation?.type === 'TSTypeAnnotation'
							? v.id.typeAnnotation.typeAnnotation
							: null;
					variables.set(lower(v.id.name), this.typeOf(t) ?? VARIANT);
				}
				others = true;
			} else if (
				d.type === 'ClassDeclaration' &&
				d.id &&
				(!cls || lower(d.id.name) === lower(name))
			) {
				cls = this.classInfo(d);
			}
		}
		// A file that holds one class and nothing else is that class's module.
		const lone = cls !== null && !others && (head.name === null || lower(cls.name) === lower(name));
		const isClass = head.isClass || lone;
		const moduleName = lone && head.name === null ? (cls?.name ?? name) : name;
		return {
			name: moduleName,
			kind: isClass ? 'class' : 'standard',
			source,
			functions,
			variables,
			cls: isClass ? cls : null,
		};
	}

	private returnType(
		t: B.TSTypeAnnotation | B.TypeAnnotation | B.Noop | null | undefined,
	): VbaType | null {
		return t?.type === 'TSTypeAnnotation' ? this.typeOf(t.typeAnnotation) : null;
	}

	private classInfo(d: B.ClassDeclaration): ClassInfo {
		const members = new Map<string, MemberInfo>();
		const add = (name: string, kind: MemberInfo['kind'], type: VbaType | null): void => {
			if (!members.has(lower(name))) members.set(lower(name), { name, kind, type });
		};
		for (const m of d.body.body) {
			if (m.type === 'ClassProperty' && m.key.type === 'Identifier') {
				const isEvent =
					m.value?.type === 'NewExpression' &&
					m.value.callee.type === 'Identifier' &&
					m.value.callee.name === 'VbEvent';
				const t =
					m.typeAnnotation?.type === 'TSTypeAnnotation' ? m.typeAnnotation.typeAnnotation : null;
				add(m.key.name, isEvent ? 'event' : 'field', isEvent ? null : (this.typeOf(t) ?? VARIANT));
			} else if (
				m.type === 'ClassMethod' &&
				m.key.type === 'Identifier' &&
				m.kind !== 'constructor'
			) {
				const accessor = /^(get|let|set)_(.+)$/.exec(m.key.name);
				const type = this.returnType(m.returnType);
				if (m.kind === 'get' || m.kind === 'set') add(m.key.name, 'property', type);
				else if (accessor)
					add(accessor[2] as string, 'property', accessor[1] === 'get' ? type : null);
				else add(m.key.name, 'method', type);
			}
		}
		const implementsList = (d.implements ?? []).flatMap((i) =>
			i.type === 'TSExpressionWithTypeArguments' && i.expression.type === 'Identifier'
				? [i.expression.name]
				: [],
		);
		return { name: d.id?.name ?? '', members, implements: implementsList };
	}
}
