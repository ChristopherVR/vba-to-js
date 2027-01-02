// Classes and records on the way back. A class is a class module's members: fields (`WithEvents`
// when the class hooks their events), events (`readonly E = new VbEvent<[x: Long]>()`), the
// constructor as `Class_Initialize`, accessors and `get_X`/`let_X`/`set_X` methods as Property
// procedures, other methods as Sub/Function. A member that implements an interface's member is
// `Private ... Interface_Member` again. An interface is a `Type`, its array fields sized from
// the record's factory.
import type * as B from '@babel/types';
import {
	DEFAULT_GET,
	DEFAULT_LET,
	DEFAULT_SET,
	DISPATCH_PREFIX,
	FRIEND_MARKER,
	INTERFACE_MEMBERS,
	MEMBER_CLASSES,
	NEW_ENUM,
	OWNED_FIELDS,
	PRAGMA,
	RESULT_TYPES,
	STORED_MEMBERS,
	WATCHED_FIELDS,
} from '../bridge/names';
import { vbaIdentifier } from './own-names';
import { vbaMember } from '../bridge/names';
import { setterOf, takesAny } from './class-info';
import { ClassSubstitutes } from './class-members';
import type { ModuleContext, ProcedureKind } from './context';
import { shortType } from './declaration-style';
import { isFriendMetadata } from './friend-metadata';
import { InterfaceMembers } from './interface-members';
import { hookedFields, newFields, staticFields } from './module-scan';
import type { RecordFactory } from './record-factory';
import { functionKind, type ProcedureSpec, type StaticLocal } from './procedure-spec';
import { ProcedureWriter } from './procedures';
import { publicFields } from './public-fields';
import type { StatementWriter } from './statements';
import { VARIANT, asClause, type VbaType } from './types';
import { boundsText, isConstant } from './variables';

const lower = (s: string): string => s.toLowerCase();

function isDispatchMetadata(m: B.Node): boolean {
	return (
		m.type === 'ClassProperty' &&
		!!m.static &&
		!!m.readonly &&
		!m.computed &&
		m.key.type === 'StringLiteral' &&
		(m.key.value === MEMBER_CLASSES ||
			(([
				DEFAULT_GET,
				DEFAULT_LET,
				DEFAULT_SET,
				NEW_ENUM,
				INTERFACE_MEMBERS,
				STORED_MEMBERS,
				RESULT_TYPES,
			].includes(m.key.value) ||
				(m.key.value.startsWith(DISPATCH_PREFIX) &&
					/^(get|let|set|ref|params|types|alias):[^:]+$/.test(
						m.key.value.slice(DISPATCH_PREFIX.length),
					))) &&
				m.value?.type === 'StringLiteral'))
	);
}

/** The fields that count references and connect events, for which VBA writes nothing. */
const isInstanceSetup = (m: B.Node): boolean =>
	m.type === 'ClassProperty' &&
	m.key.type === 'StringLiteral' &&
	(m.key.value === OWNED_FIELDS || m.key.value === WATCHED_FIELDS);

const annotation = (n: {
	typeAnnotation?: B.TSTypeAnnotation | B.TypeAnnotation | B.Noop | null;
}): B.TSType | null =>
	n.typeAnnotation?.type === 'TSTypeAnnotation' ? n.typeAnnotation.typeAnnotation : null;

/** `newArray('Long', [1, 5])` as `(1 To 5)`, or `()` for any other array initialiser. */
function dimsOf(init: B.Node | null | undefined, t: VbaType, st: StatementWriter): string {
	if (
		init?.type === 'CallExpression' &&
		['newArray', 'newObjectArray', 'newFixedStringArray'].includes(
			st.x.calls.helperName(init.callee) ?? '',
		) &&
		init.arguments.length > 1
	) {
		const bounds = init.arguments.slice(1);
		if (
			bounds.every((b) =>
				b.type === 'ArrayExpression'
					? b.elements.every((e) => !!e && isConstant(e, st.x))
					: isConstant(b, st.x),
			)
		)
			return `(${boundsText(st.x, bounds)})`;
	}
	return t.array ? '()' : '';
}

/**
 * The constructor every form has, which VBA writes nothing for: `super('Dialog'); Load(this);`, or
 * `super('Dialog');` where whoever makes the form awaits its Load.
 */
function formConstructor(d: B.ClassDeclaration): B.ClassMethod | undefined {
	const m = d.body.body.find(
		(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
	);
	const calls = m?.body.body.map((s) =>
		s.type === 'ExpressionStatement' && s.expression.type === 'CallExpression'
			? s.expression.callee
			: null,
	);
	return calls?.[0]?.type === 'Super' &&
		(calls.length === 1 || (calls.length === 2 && calls[1]?.type === 'Identifier'))
		? m
		: undefined;
}

/** Whether `f = new C(...)` needs more than `As New C`: arguments, or a class others extend. */
const needsSet = (v: B.NewExpression, t: VbaType): boolean =>
	!!t.dict ||
	!!t.list ||
	!!t.base ||
	t.name === 'Variant' ||
	v.arguments.length > 0 ||
	// `clock: Clock = new FixedClock()`: `As New Clock` would make an empty one of the interface.
	(v.callee.type === 'Identifier' &&
		vbaIdentifier(v.callee.name).toLowerCase() !== t.name.toLowerCase());

export class ClassWriter {
	constructor(
		private readonly ctx: ModuleContext,
		private readonly st: StatementWriter,
	) {}

	private get w() {
		return this.ctx.writer;
	}

	private subs: ClassSubstitutes | null = null;
	private friendLines: Set<number> | undefined;
	private readonly friendMembers = new Set<string>();

	private get sub(): ClassSubstitutes {
		this.subs ??= new ClassSubstitutes(this.ctx, this.st);
		return this.subs;
	}

	/** An interface with methods, as a class module of its own. */
	interfaceModule(s: B.Statement, d: B.TSInterfaceDeclaration): void {
		this.sub.interfaceModule(s, d);
	}

	/** An interface as a user-defined `Type`. */
	record(
		s: B.Statement,
		d: B.TSInterfaceDeclaration,
		visibility: string,
		factory: RecordFactory | null,
	): void {
		this.st.lead(s);
		this.w.line(`${visibility} Type ${vbaIdentifier(d.id.name)}`);
		this.st.heading(d.body.loc?.start.line, d.body.body[0]);
		this.ctx.comments.reached(d.loc?.start.line ?? 0);
		this.w.nested(() => {
			for (const m of d.body.body) {
				if (m.type !== 'TSPropertySignature' || m.key.type !== 'Identifier') {
					this.ctx.unsupported(m, 'A Type has only fields');
					continue;
				}
				const name = m.key.name;
				const t = this.ctx.program.typeOf(annotation(m)) ?? VARIANT;
				const init = factory?.initial.properties.find(
					(p): p is B.ObjectProperty =>
						p.type === 'ObjectProperty' && p.key.type === 'Identifier' && p.key.name === name,
				)?.value;
				const auto =
					factory?.created.has(name) ||
					(init?.type === 'CallExpression' &&
						this.st.x.calls.helperName(init.callee) === 'newObjectArray');
				const clause = auto && t.object ? ` As New ${t.name}` : asClause(t);
				// A member may have the name of a keyword, which Excel refuses in brackets here.
				this.st.line(m, `${vbaMember(name)}${dimsOf(init, t, this.st)}${clause}`);
			}
			this.st.close(d.loc?.end.line ?? 0);
		});
		this.w.line('End Type');
		this.st.beside(d.loc?.end.line);
	}

	/** A class: the members of a class module. */
	write(s: B.Statement, d: B.ClassDeclaration): void {
		this.st.lead(s);
		this.ctx.comments.reached(d.body.loc?.start.line ?? 0);
		const interfaces = new Map<string, string>();
		const contracts = this.ctx.handwritten ? new InterfaceMembers(this.ctx) : null;
		for (const i of contracts?.implemented() ?? []) this.w.line(`Implements ${i.id.name}`);
		for (const i of contracts ? [] : (this.ctx.info.cls?.implements ?? [])) {
			const pragma = this.ctx.info.source.comments.some((c) =>
				new RegExp(`^ ?${PRAGMA} Implements ${i}\\s*$`, 'i').test(c.value),
			);
			if (!pragma) this.w.line(`Implements ${i}`);
			for (const m of this.ctx.program.classes.get(lower(i))?.members.keys() ?? [])
				interfaces.set(m, i);
		}
		const constructor = this.ctx.isForm ? formConstructor(d) : undefined;
		if (d.superClass && !this.ctx.isForm)
			this.ctx.unsupported(
				d.superClass,
				'Only a class of the program, Error (or another of its kind), Map, Set and Array can be extended, as VBA classes have no inheritance: keep an object of the base class in a field',
			);
		for (const dec of [
			...(d.decorators ?? []),
			...d.body.body.flatMap((m) => ('decorators' in m ? (m.decorators ?? []) : [])),
		])
			this.ctx.unsupported(
				dec,
				'A decorator has no VBA form (VBA runs no code when a class is declared): call the function on the object after it is created',
			);
		this.sub.parameterFields(d);
		const hooked = hookedFields(d);
		const created = newFields(d);
		const variables = publicFields(d);
		let first: readonly string[] = variables.after('');
		const start = (): void => {
			for (const line of first) this.w.line(line);
			first = [];
		};
		for (const m of d.body.body) {
			if (m.type === 'ClassProperty' && m.key.type === 'Identifier') {
				const t = this.ctx.program.typeOf(annotation(m)) ?? VARIANT;
				const name = created.of.get(m)?.name ?? m.key.name;
				this.ctx.globals.set(lower(name), {
					vbaName: vbaIdentifier(name),
					type: t,
					ref: false,
				});
			}
		}
		this.friendMembers.clear();
		for (const m of d.body.body.filter(isFriendMetadata)) {
			for (const e of m.value.elements) {
				if (e?.type === 'StringLiteral') this.friendMembers.add(e.value);
			}
		}
		// A field `load_count` of someone's own is no Static variable of `load`.
		const statics = staticFields(d, !this.ctx.handwritten);
		for (const m of d.body.body) {
			if (
				isFriendMetadata(m) ||
				isDispatchMetadata(m) ||
				isInstanceSetup(m) ||
				m === constructor ||
				statics.hidden.has(m) ||
				created.hidden.has(m) ||
				variables.hidden.has(m)
			) {
				this.st.lead(m);
				start();
				this.ctx.comments.reached(m.loc?.end.line ?? 0);
				continue;
			}
			this.st.lead(m);
			start();
			const cell = created.of.get(m);
			if (cell) {
				const t = this.ctx.program.typeOf(annotation(m as B.ClassProperty)) ?? VARIANT;
				const visibility = cell.isPrivate ? 'Private' : 'Public';
				this.st.line(m, `${visibility} ${vbaIdentifier(cell.name)} As New ${t.name}`);
			} else if (m.type === 'ClassProperty') {
				this.property(m, hooked);
				if (m.key.type === 'Identifier')
					for (const line of variables.after(m.key.name)) this.w.line(line);
			} else if (m.type === 'ClassMethod') this.method(m, interfaces, statics.of.get(m) ?? []);
			else {
				this.ctx.unsupported(
					m,
					m.type === 'ClassPrivateProperty' || m.type === 'ClassPrivateMethod'
						? 'A #private member has no VBA form: use a private member (private x) instead'
						: m.type === 'StaticBlock'
							? 'A static block has no VBA form: move its statements to a module procedure'
							: `A class ${m.type} has no VBA form`,
				);
				this.ctx.comments.reached(m.loc?.end.line ?? 0);
			}
		}
		this.sub.initialize();
		contracts?.write();
		this.st.close(d.loc?.end.line ?? 0);
	}

	private property(m: B.ClassProperty, hooked: ReadonlySet<string>): void {
		if (m.computed) return this.computed(m);
		if (m.key.type !== 'Identifier' || m.static) {
			this.ctx.unsupported(
				m,
				'A static field whose name is not a plain one has no VBA form: use a module variable',
			);
			return;
		}
		const name = m.key.name;
		const v = m.value;
		const visibility =
			m.accessibility === 'private' || m.accessibility === 'protected' ? 'Private' : 'Public';
		if (
			v?.type === 'NewExpression' &&
			v.callee.type === 'Identifier' &&
			v.callee.name === 'VbEvent'
		) {
			const tuple = v.typeParameters?.params[0];
			const params =
				tuple?.type === 'TSTupleType'
					? tuple.elementTypes.map((e: B.TSType | B.TSNamedTupleMember, i: number) =>
							this.eventParam(e, i),
						)
					: [];
			this.st.line(m, `Public Event ${vbaIdentifier(name)}(${params.join(', ')})`);
			return;
		}
		const t = this.ctx.handwritten
			? (this.ctx.info.cls?.members.get(name.toLowerCase())?.type ?? VARIANT)
			: (this.ctx.program.typeOf(annotation(m)) ?? VARIANT);
		const withEvents = hooked.has(name) ? 'WithEvents ' : '';
		// `As New C` for a class of the program; a Map, Set or array is set in Class_Initialize.
		const autoArray =
			v?.type === 'CallExpression' &&
			t.object &&
			t.array &&
			this.st.x.calls.helperName(v.callee) === 'newObjectArray';
		const isNew =
			autoArray ||
			(v?.type === 'NewExpression' &&
				!(this.ctx.handwritten && (v.arguments.length > 0 || needsSet(v, t))))
				? 'New '
				: '';
		// `0 as Color`, for an Enum that has no such member.
		const zero = v?.type === 'TSAsExpression' ? v.expression : v;
		// (A Variant starts as Empty, which is undefined.)
		const isOpen = this.ctx.handwritten && t.name === 'Variant';
		const defaults =
			!v ||
			!zero ||
			isNew ||
			(v.type === 'NullLiteral' && t.nullText === true) ||
			['Nothing', 'ZeroDate'].includes(v.type === 'Identifier' ? v.name : '') ||
			(!isOpen &&
				((zero.type === 'NumericLiteral' && zero.value === 0) ||
					(v.type === 'StringLiteral' && v.value === '') ||
					(v.type === 'BooleanLiteral' && !v.value))) ||
			(v.type === 'CallExpression' && !this.ctx.handwritten);
		if (
			(!defaults || (v && !isNew && this.ctx.handwritten && v.type === 'NewExpression')) &&
			!this.sub.fieldValue(m, name, t)
		)
			this.ctx.unsupported(
				m,
				'A field cannot have an initial value in VBA; set it in Class_Initialize',
			);
		this.st.line(
			m,
			`${visibility} ${withEvents}${vbaIdentifier(name)}${dimsOf(v, t, this.st)}${isNew ? ` As ${isNew}${t.name}` : (shortType(this.ctx, name, t) ?? asClause(t))}`,
		);
	}

	private computed(m: B.Node): void {
		this.ctx.unsupported(
			m,
			'A member whose name is only known when the program runs has no VBA form (VBA fixes the names of a class): give it a name, or keep its value in a Map',
		);
	}

	/** `[value: Long]` as `ByVal value As Long`; `Ref<T>` is ByRef. */
	private eventParam(e: B.TSType | B.TSNamedTupleMember, i: number): string {
		const label = e.type === 'TSNamedTupleMember' ? e.label.name : `arg${i + 1}`;
		const t =
			this.ctx.program.typeOf(e.type === 'TSNamedTupleMember' ? e.elementType : e) ?? VARIANT;
		const passing = t.ref || t.byRef || t.array ? '' : 'ByVal ';
		const short = shortType(this.ctx, label, t);
		if (short !== undefined) return `${passing}${vbaIdentifier(label)}${short}`;
		return `${passing}${vbaIdentifier(label)}${t.array ? '()' : ''} As ${t.name}`;
	}

	private method(
		m: B.ClassMethod,
		interfaces: ReadonlyMap<string, string>,
		statics: readonly StaticLocal[],
	): void {
		if (m.computed) return this.computed(m);
		if (m.key.type !== 'Identifier' || m.static) {
			this.ctx.unsupported(
				m,
				'A static method whose name is not a plain one has no VBA form: use a module function',
			);
			return;
		}
		const writer = new ProcedureWriter(this.ctx);
		if (m.kind === 'constructor') {
			if (this.ctx.handwritten) return this.sub.constructorMethod(m, this.ctx.info.name);
			writer.write({
				node: m,
				kind: 'Sub',
				name: 'Class_Initialize',
				visibility: 'Private',
				statics: [],
			});
			return;
		}
		let name = m.key.name;
		let kind: ProcedureKind;
		const prefixed = /^(get|let|set)_(.+)$/.exec(name);
		if (m.kind === 'get') kind = 'Property Get';
		else if (m.kind === 'set') {
			kind = setterOf(m, this.ctx.program) === 'set' ? 'Property Set' : 'Property Let';
		} else if (prefixed) {
			kind =
				prefixed[1] === 'get'
					? 'Property Get'
					: prefixed[1] === 'let'
						? 'Property Let'
						: 'Property Set';
			name = prefixed[2] as string;
		} else kind = functionKind(m, this.ctx);
		const iface = interfaces.get(lower(name));
		name = this.ctx.interfaceMember(name);
		let visibility: ProcedureSpec['visibility'] =
			m.accessibility === 'private' || m.accessibility === 'protected' ? 'Private' : 'Public';
		if (
			visibility === 'Public' &&
			(this.friendMembers.has(`${m.kind}:${m.key.name}`) || this.friendMarker(m))
		)
			visibility = 'Friend';
		if (iface) {
			name = `${iface}_${name}`;
			visibility = 'Private';
		}
		const own = { node: m, name: vbaIdentifier(name), visibility, statics };
		writer.write({ ...own, kind });
		// `Set box.value = p` needs a procedure of its own.
		if (this.ctx.handwritten && m.kind === 'set' && takesAny(m, this.ctx.program))
			new ProcedureWriter(this.ctx).write({ ...own, kind: 'Property Set' });
	}

	/** A leading marker inside this method only; never infer a scope from arbitrary comments. */
	private friendMarker(method: B.ClassMethod): boolean {
		const start = method.body.loc?.start.line;
		if (start === undefined) return false;
		const firstCode = method.body.body[0]?.loc?.start.line ?? method.body.loc?.end.line ?? start;
		this.friendLines ??= new Set(
			this.ctx.info.source.comments.flatMap((c) =>
				c.type === 'CommentLine' && c.loc && c.value.trim() === FRIEND_MARKER
					? [c.loc.start.line]
					: [],
			),
		);
		return start + 1 < firstCode && this.friendLines.has(start + 1);
	}
}
