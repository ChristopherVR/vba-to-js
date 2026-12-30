// Module-level declarations other than procedures: constants, enums, user-defined types (an
// interface and a `newX()` factory), variables (exported when Public, a `let_x` setter when
// another module assigns them), events, Declare statements, and the lines with no TypeScript
// meaning (Option, Attribute, DefType, the class header), kept as `// @vba` pragma comments.
import type {
	ConstDeclaration,
	DeclareStatement,
	EnumDeclaration,
	EventDeclaration,
	Parameter,
	Span,
	TypeDeclaration,
	VariableDeclaration,
} from 'vba-interpreter/lang';
import { tsName } from '../bridge/identifiers';
import { tsIdentifier } from '../bridge/names';
import { assign, call, id, member, str, type ClassMember, type Expr, type Stmt } from '../ts/ast';
import { at, type ModuleContext } from './context';
import type { ExpressionTranslator } from './expressions';
import { impliedType } from '../order/event-params';
import { commentText } from './comments';
import { pragma } from './jumps';
import { holdsObject } from './lifetime';
import { NULL_TEXT } from './null-text';
import { slotType, autoInstance, autoNew, declareVariable, hooked, newInstance } from './locals';

type ClassField = Extract<ClassMember, { kind: 'field' }>;

export class DeclarationTranslator {
	constructor(
		private readonly ctx: ModuleContext,
		private readonly x: ExpressionTranslator,
	) {}

	constants(d: ConstDeclaration, exported: boolean): Stmt[] {
		return d.declarators.map((c) => {
			const sym = this.ctx.module.consts.find((s) => s.nameRef === c.name);
			const type = c.asClause && sym?.type ? this.ctx.types.ts(sym.type) : undefined;
			return {
				kind: 'var',
				keyword: 'const',
				name: this.ctx.valueName(c.name.name),
				type,
				init: sym?.type ? this.x.coerced(c.value, sym.type) : this.x.expr(c.value),
				exported: exported && sym?.isPublic === true,
				at: at(c.span),
			};
		});
	}

	enumeration(d: EnumDeclaration, exported: boolean): Stmt {
		return {
			kind: 'enum',
			name: tsName(d.name.name),
			exported: exported && d.scope !== 'Private',
			heading: this.heading(d.members[0]?.span ?? d.span),
			members: d.members.map((m) => ({
				name: m.name.name,
				value: m.value ? this.x.expr(m.value) : undefined,
				...this.beside(m.span),
			})),
			after: this.ctx.comments.before(d.span.end.offset).map(commentText),
			at: at(d.span),
		};
	}

	/** The comment on the first line of a Type or an Enum, before its first item. */
	private heading(item: Span): string | undefined {
		const c = this.ctx.comments.heading(item.start.offset);
		return c && commentText(c);
	}

	/** The comments above an item of a Type or an Enum, and the one beside it. */
	private beside(item: Span): { before: string[]; trailing: string | undefined } {
		const before = this.ctx.comments.before(item.start.offset).map(commentText);
		const c = this.ctx.comments.trailingOn(item.end.line);
		return { before, trailing: c && commentText(c) };
	}

	/**
	 * `Type Point ... End Type`: `interface Point` and `function newPoint(): Point`. With a
	 * Class_Terminate in the project, a record holds the objects its fields can hold.
	 */
	record(d: TypeDeclaration, exported: boolean): Stmt[] {
		const udt = this.ctx.module.udts.find((u) => u.declaration === d);
		if (!udt) return [];
		const isExported = exported && d.scope !== 'Private';
		const heading = this.heading(d.members[0]?.span ?? d.span);
		const fields = udt.fields.map((f, i) => ({
			name: f.name,
			type: slotType(this.x, f, this.ctx.types.ts(this.ctx.facts.ranks.typed(f))),
			...this.beside(d.members[i]?.span ?? d.span),
		}));
		const after = this.ctx.comments.before(d.span.end.offset).map(commentText);
		const object: Expr = {
			kind: 'object',
			entries: udt.fields.map((f) => {
				const bounds =
					f.bounds && f.bounds.length > 0 ? this.x.bounds(f.bounds).map((b) => [b]) : null;
				return {
					name: f.name,
					value: this.ctx.facts.nullText.has(f)
						? NULL_TEXT
						: (this.ctx.types.initial(
								this.x,
								f.type,
								bounds,
								f.type.kind === 'array' && f.isNew === true,
							) ?? this.x.helper('Empty')),
				};
			}),
		};
		const autos = udt.fields.flatMap((f) => {
			if (!f.isNew || f.type.kind !== 'object') return [];
			const create = this.ctx.types.initial(this.x, f.type, null, true) as Expr;
			return [{ name: f.name, value: { kind: 'arrow', params: [], body: create } as Expr }];
		});
		const made = autos.length
			? call(this.x.helper('autoFields'), [object, { kind: 'object', entries: autos }])
			: object;
		const held = this.ctx.facts.terminators
			? udt.fields.filter((f) => holdsObject(f.type)).map((f) => str(f.name))
			: [];
		const value = held.length ? call(this.x.helper('countedRecord'), [made, ...held]) : made;
		return [
			{
				kind: 'interface',
				name: tsName(d.name.name),
				exported: isExported,
				heading,
				fields,
				after,
				at: at(d.span),
			},
			{
				kind: 'function',
				name: this.ctx.generated().factory(tsName(d.name.name)),
				params: [],
				returnType: tsName(d.name.name),
				body: [{ kind: 'return', value }],
				exported: isExported,
			},
		];
	}

	/** Module variables: `let x: T = init` (standard module) or fields (class). */
	variables(d: VariableDeclaration): { stmts: Stmt[]; fields: ClassMember[] } {
		const stmts: Stmt[] = [];
		const fields: ClassMember[] = [];
		const isPublic = d.keyword === 'Public' || d.keyword === 'Global';
		for (const declarator of d.declarators) {
			const sym = this.ctx.module.variables.find((v) => v.declaration === declarator);
			if (!sym) continue;
			const name = this.ctx.valueName(sym.name);
			const decl = declareVariable(this.x, sym, name, { exported: isPublic });
			if (this.ctx.isClass && decl.kind === 'var') {
				if (newInstance(sym) && decl.init) {
					fields.push(...this.newField(name, decl.type ?? '', decl.init, isPublic, decl.at));
					continue;
				}
				fields.push({
					kind: 'field',
					name,
					type: decl.type,
					init: decl.init,
					access: isPublic ? undefined : 'private',
					at: decl.at,
				});
				continue;
			}
			stmts.push(decl);
			if (this.ctx.facts.sharedWrites.has(sym) && !autoInstance(sym)) {
				const type = slotType(this.x, sym, this.ctx.types.ts(this.ctx.facts.ranks.typed(sym)));
				const value = name.toLowerCase() === 'value' ? 'newValue' : 'value';
				stmts.push({
					kind: 'function',
					name: this.ctx.generated().setter(name),
					params: [{ name: value, type }],
					body: [{ kind: 'expr', expr: assign(id(name), hooked(this.x, sym, id(value))) }],
					exported: true,
				});
			}
		}
		return { stmts, fields };
	}

	/**
	 * `Public Cell As New Score` in a class: a private cell and the accessors that read and set it,
	 * so the first read creates the object and callers still see a property named Cell.
	 */
	private newField(
		name: string,
		type: string,
		init: Expr,
		isPublic: boolean,
		where: ClassField['at'],
	): ClassMember[] {
		const cell = this.ctx.generated().hoisted(name, 'new');
		const place = member(member(id('this'), cell), 'value');
		const access = isPublic ? undefined : ('private' as const);
		return [
			{
				kind: 'field',
				name: cell,
				type: `${this.ctx.imports.type('Ref')}<${type}>`,
				init: autoNew(this.x, init),
				access: 'private',
				readonly: true,
				at: where,
			},
			{
				kind: 'get',
				name,
				params: [],
				returnType: type,
				body: [{ kind: 'return', value: place }],
				access,
			},
			{
				kind: 'set',
				name,
				params: [{ name: 'value', type }],
				body: [{ kind: 'expr', expr: assign(place, id('value')) }],
				access,
			},
		];
	}

	/** `Event Changed(ByVal x As Long)`: `readonly Changed = new VbEvent<[x: Long]>();`. */
	event(d: EventDeclaration): ClassMember {
		const event = this.ctx.facts.eventOf(this.ctx.module, d.name.name);
		const refs = (event && this.ctx.facts.eventRefs.get(event)) ?? new Set<number>();
		const params = d.parameters
			.map((p, i) => {
				const type = this.paramType(p);
				// Its handlers must pass each parameter as the event does.
				const passing = refs.has(i) ? 'Ref' : p.passing === 'ByVal' || p.isArray ? null : 'ByRef';
				return `${tsIdentifier(p.name.name)}: ${passing ? `${this.ctx.imports.type(passing)}<${type}>` : type}`;
			})
			.join(', ');
		return {
			kind: 'field',
			name: d.name.name,
			readonly: true,
			init: {
				kind: 'new',
				callee: this.x.helper('VbEvent'),
				typeArgs: [`[${params}]`],
				args: [],
			},
			at: at(d.span),
		};
	}

	/** `Declare Function ...`: kept as a pragma, with a stand-in that raises error 445. */
	declare(d: DeclareStatement): Stmt[] {
		this.ctx.bag.warning(
			'unsupported',
			`Declare ${d.name.name}: DLL calls cannot run in TypeScript; calling it raises error 445`,
			d.span,
		);
		return [
			pragma(this.x.sourceText(d).trim(), d),
			{
				kind: 'var',
				keyword: 'const',
				name: this.ctx.valueName(d.name.name),
				init: call(this.x.helper('declared'), [str(d.name.name)]),
				at: at(d.span),
			},
		];
	}

	/** The TypeScript type of a parameter written in a declaration with no bound symbol. */
	private paramType(p: Parameter): string {
		const t = p.asClause?.type;
		const { types } = this.ctx;
		const type = t ? types.named(t) : types.declaration(impliedType(this.ctx.module, p), p);
		return p.isArray ? `${type}[]` : type;
	}
}
