// Classes and records on the way back. A class is a class module's members: fields (`WithEvents`
// when the class hooks their events), events (`readonly E = new VbEvent<[x: Long]>()`), the
// constructor as `Class_Initialize`, accessors and `get_X`/`let_X`/`set_X` methods as Property
// procedures, other methods as Sub/Function. A member that implements an interface's member is
// `Private ... Interface_Member` again. An interface is a `Type`, its array fields sized from
// the record's factory.
import type * as B from '@babel/types';
import { PRAGMA, vbaIdentifier } from '../bridge/names';
import type { ModuleContext, ProcedureKind } from './context';
import { functionKind, ProcedureWriter, type StaticLocal } from './procedures';
import type { StatementWriter } from './statements';
import { VARIANT, type VbaType } from './types';
import { boundsText, isConstant } from './variables';

const lower = (s: string): string => s.toLowerCase();

const annotation = (n: {
	typeAnnotation?: B.TSTypeAnnotation | B.TypeAnnotation | B.Noop | null;
}): B.TSType | null =>
	n.typeAnnotation?.type === 'TSTypeAnnotation' ? n.typeAnnotation.typeAnnotation : null;

/** `newArray('Long', [1, 5])` as `(1 To 5)`, or `()` for any other array initialiser. */
function dimsOf(init: B.Node | null | undefined, t: VbaType, st: StatementWriter): string {
	if (
		init?.type === 'CallExpression' &&
		init.callee.type === 'Identifier' &&
		init.callee.name === 'newArray' &&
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

export class ClassWriter {
	constructor(
		private readonly ctx: ModuleContext,
		private readonly st: StatementWriter,
	) {}

	private get w() {
		return this.ctx.writer;
	}

	/** An interface as a user-defined `Type`. */
	record(
		s: B.Statement,
		d: B.TSInterfaceDeclaration,
		visibility: string,
		factory: B.ObjectExpression | null,
	): void {
		this.st.lead(s);
		this.w.line(`${visibility} Type ${vbaIdentifier(d.id.name)}`);
		this.w.nested(() => {
			for (const m of d.body.body) {
				if (m.type !== 'TSPropertySignature' || m.key.type !== 'Identifier') {
					this.ctx.unsupported(m, 'A Type has only fields');
					continue;
				}
				const name = m.key.name;
				const t = this.ctx.program.typeOf(annotation(m)) ?? VARIANT;
				const init = factory?.properties.find(
					(p): p is B.ObjectProperty =>
						p.type === 'ObjectProperty' && p.key.type === 'Identifier' && p.key.name === name,
				)?.value;
				this.st.line(m, `${vbaIdentifier(name)}${dimsOf(init, t, this.st)} As ${t.name}`);
			}
		});
		this.st.close(d.loc?.end.line ?? 0);
		this.w.line('End Type');
	}

	/** A class: the members of a class module. */
	write(s: B.Statement, d: B.ClassDeclaration): void {
		this.st.lead(s);
		this.ctx.comments.reached(d.body.loc?.start.line ?? 0);
		const interfaces = new Map<string, string>();
		for (const i of this.ctx.info.cls?.implements ?? []) {
			const pragma = this.ctx.info.source.comments.some((c) =>
				new RegExp(`^ ?${PRAGMA} Implements ${i}\\s*$`, 'i').test(c.value),
			);
			if (!pragma) this.w.line(`Implements ${i}`);
			for (const m of this.ctx.program.classes.get(lower(i))?.members.keys() ?? [])
				interfaces.set(m, i);
		}
		const hooked = hookedFields(d);
		for (const m of d.body.body) {
			if (m.type === 'ClassProperty' && m.key.type === 'Identifier') {
				const t = this.ctx.program.typeOf(annotation(m)) ?? VARIANT;
				this.ctx.globals.set(lower(m.key.name), {
					vbaName: vbaIdentifier(m.key.name),
					type: t,
					ref: false,
				});
			}
		}
		const statics = staticFields(d);
		for (const m of d.body.body) {
			if (statics.hidden.has(m)) {
				this.st.lead(m);
				this.ctx.comments.reached(m.loc?.end.line ?? 0);
				continue;
			}
			this.st.lead(m);
			if (m.type === 'ClassProperty') this.property(m, hooked);
			else if (m.type === 'ClassMethod') this.method(m, interfaces, statics.of.get(m) ?? []);
			else {
				this.ctx.unsupported(m, `A class ${m.type} has no VBA equivalent`);
				this.ctx.comments.reached(m.loc?.end.line ?? 0);
			}
		}
		this.st.close(d.loc?.end.line ?? 0);
	}

	private property(m: B.ClassProperty, hooked: ReadonlySet<string>): void {
		if (m.key.type !== 'Identifier' || m.static) {
			this.ctx.unsupported(m, 'Only instance fields have a VBA equivalent');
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
		const t = this.ctx.program.typeOf(annotation(m)) ?? VARIANT;
		const withEvents = hooked.has(name) ? 'WithEvents ' : '';
		const isNew = v?.type === 'NewExpression' ? 'New ' : '';
		const defaults =
			!v ||
			isNew ||
			['Nothing', 'ZeroDate'].includes(v.type === 'Identifier' ? v.name : '') ||
			(v.type === 'NumericLiteral' && v.value === 0) ||
			(v.type === 'StringLiteral' && v.value === '') ||
			(v.type === 'BooleanLiteral' && !v.value) ||
			v.type === 'CallExpression';
		if (!defaults)
			this.ctx.unsupported(
				m,
				'A field cannot have an initial value in VBA; set it in Class_Initialize',
			);
		this.st.line(
			m,
			`${visibility} ${withEvents}${vbaIdentifier(name)}${dimsOf(v, t, this.st)} As ${isNew}${t.name}`,
		);
	}

	/** `[value: Long]` as `ByVal value As Long`; `Ref<T>` is ByRef. */
	private eventParam(e: B.TSType | B.TSNamedTupleMember, i: number): string {
		const label = e.type === 'TSNamedTupleMember' ? e.label.name : `arg${i + 1}`;
		const t =
			this.ctx.program.typeOf(e.type === 'TSNamedTupleMember' ? e.elementType : e) ?? VARIANT;
		return `${t.ref ? '' : 'ByVal '}${vbaIdentifier(label)} As ${t.name}`;
	}

	private method(
		m: B.ClassMethod,
		interfaces: ReadonlyMap<string, string>,
		statics: readonly StaticLocal[],
	): void {
		if (m.key.type !== 'Identifier' || m.static) {
			this.ctx.unsupported(m, 'Only instance methods have a VBA equivalent');
			return;
		}
		const writer = new ProcedureWriter(this.ctx);
		if (m.kind === 'constructor') {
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
			const p = m.params[0];
			const t = p && p.type === 'Identifier' ? this.ctx.program.typeOf(annotation(p)) : null;
			kind = t?.object ? 'Property Set' : 'Property Let';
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
		let visibility =
			m.accessibility === 'private' || m.accessibility === 'protected' ? 'Private' : 'Public';
		if (iface) {
			name = `${iface}_${name}`;
			visibility = 'Private';
		}
		writer.write({ node: m, kind, name: vbaIdentifier(name), visibility, statics });
	}
}

/** The fields a class hooks events of (`this.f = hookEvents(this, 'f', v)`): `WithEvents`. */
function hookedFields(d: B.ClassDeclaration): Set<string> {
	const out = new Set<string>();
	const visit = (n: unknown): void => {
		if (!n || typeof n !== 'object') return;
		if (Array.isArray(n)) return n.forEach(visit);
		const node = n as B.Node;
		if (
			'type' in node &&
			node.type === 'CallExpression' &&
			node.callee.type === 'Identifier' &&
			node.callee.name === 'hookEvents'
		) {
			const name = node.arguments[1];
			if (name?.type === 'StringLiteral') out.add(name.value);
		}
		for (const [k, v] of Object.entries(node)) if (k !== 'loc') visit(v);
	};
	visit(d.body);
	return out;
}

/** The translator's hoisted statics of methods: `private Tick_n` fields right before `Tick()`. */
function staticFields(d: B.ClassDeclaration): {
	hidden: Set<B.Node>;
	of: Map<B.Node, StaticLocal[]>;
} {
	const hidden = new Set<B.Node>();
	const of = new Map<B.Node, StaticLocal[]>();
	const members = d.body.body;
	members.forEach((m, i) => {
		if (m.type !== 'ClassMethod' || m.key.type !== 'Identifier') return;
		const prefix = `${m.key.name}_`;
		const found: StaticLocal[] = [];
		for (let j = i - 1; j >= 0; j--) {
			const f = members[j];
			if (
				f?.type !== 'ClassProperty' ||
				f.key.type !== 'Identifier' ||
				!f.key.name.startsWith(prefix)
			)
				break;
			found.unshift({ name: f.key.name, type: annotation(f) });
			hidden.add(f);
		}
		if (found.length > 0) of.set(m, found);
	});
	return { hidden, of };
}
