// A hand-written module's top level, put in the order and shape VBA needs:
// - VBA declares a module's variables, constants and enums before its first procedure, so a
//   declaration that comes after a function in the TypeScript is written before them (its
//   comments stay where they were);
// - a module variable cannot have an initial value in VBA, so a variable whose value is not a
//   constant is set by an initialiser procedure that each of the module's procedures calls
//   first (`If Not initialised Then Initialise`); a class's fields are set in Class_Initialize;
// - a `const` object of constants is one constant per property (`Limits.max` is `Limits_max`);
// - a string enum is one constant per member.
import type * as B from '@babel/types';
import { vbaIdentifier } from './own-names';
import type { ModuleContext } from './context';
import { find } from './desugar/rewrite';
import { otherInitialisers } from './other-initialisers';
import { declarationOf } from './program-info';
import type { StatementWriter } from './statements';
import type { VbaType } from './types';
import { declaredType, isConstant, isDefault } from './variables';

/** A module variable set by the initialiser. */
interface Initial {
	readonly target: string;
	readonly value: B.Expression;
	readonly type: VbaType | null;
	readonly node: B.Node;
}

/** Whether something is stored into `name.key` anywhere. */
function isStoredInto(root: readonly B.Node[], name: string): boolean {
	const isMember = (n: B.Node | null | undefined): boolean =>
		n?.type === 'MemberExpression' && n.object.type === 'Identifier' && n.object.name === name;
	const isStore = (n: B.Node): n is B.Node => {
		if (n.type === 'AssignmentExpression') return isMember(n.left);
		if (n.type === 'UpdateExpression' || n.type === 'UnaryExpression')
			return /^(?:\+\+|--|delete)$/.test(n.operator) && isMember(n.argument);
		if (n.type === 'ForOfStatement' || n.type === 'ForInStatement') return isMember(n.left);
		if (n.type === 'ArrayPattern') return n.elements.some(isMember);
		return (
			n.type === 'ObjectPattern' &&
			n.properties.some((p) => isMember((p as B.ObjectProperty).value))
		);
	};
	return root.some((s) => find(s, isStore).length > 0);
}

/** Whether every mention of `name` (but `decl`) reads one of `keys` with a dot. */
function onlyMembers(
	root: readonly B.Node[],
	name: string,
	keys: ReadonlySet<string>,
	decl: B.Node,
): boolean {
	let ok = true;
	let budget = 2_000_000;
	const walk = (n: unknown, parent: B.Node | null, key: string): void => {
		if (!ok || !n || typeof n !== 'object' || budget-- <= 0) return;
		if (Array.isArray(n)) {
			for (const c of n) walk(c, parent, key);
			return;
		}
		const node = n as B.Node;
		if (typeof (node as { type?: unknown }).type !== 'string') return;
		if (
			node.type.startsWith('TS') &&
			!/^TS(As|NonNull|Satisfies)Expression$|^TSTypeAssertion$/.test(node.type)
		)
			return;
		if (node.type === 'Identifier' && node.name === name && node !== decl) {
			const member =
				parent?.type === 'MemberExpression' || parent?.type === 'OptionalMemberExpression';
			if (member && key === 'property' && !parent.computed) return;
			if (parent?.type === 'ObjectProperty' && key === 'key' && !parent.computed) return;
			const read =
				member &&
				key === 'object' &&
				!parent.computed &&
				parent.property.type === 'Identifier' &&
				keys.has(parent.property.name);
			if (!read) ok = false;
			return;
		}
		for (const [k, v] of Object.entries(node))
			if (
				k !== 'loc' &&
				k !== 'leadingComments' &&
				k !== 'trailingComments' &&
				v &&
				typeof v === 'object'
			)
				walk(v, node, k);
	};
	walk(root, null, '');
	return ok;
}

const isDeclaration = (d: B.Node): boolean =>
	d.type === 'VariableDeclaration' || d.type === 'TSEnumDeclaration';

export class ModuleInit {
	private readonly initials: Initial[] = [];
	private visibility: 'Public' | 'Private' = 'Private';
	private names: { flag: string; sub: string } | null = null;

	constructor(
		private readonly ctx: ModuleContext,
		private readonly st: StatementWriter,
	) {}

	/** Members of an enum whose text needs a call (`ChrW(8594)`): functions, as no Const has one. */
	private readonly computed: { name: string; scope: 'Public' | 'Private'; value: string }[] = [];
	/** The initialiser's flag and procedure names, once a variable needs it. */
	get procedure(): { flag: string; sub: string } | null {
		return this.names;
	}

	/**
	 * Declarations that follow a procedure in a hand-written file: written first, in order.
	 * Returns the statements so written (their comments are written where they were).
	 */
	early(
		body: readonly B.Statement[],
		write: (s: B.Statement, moved: boolean) => void,
	): Set<B.Statement> {
		const moved = new Set<B.Statement>();
		if (!this.ctx.handwritten) return moved;
		let seenProcedure = false;
		for (const s of body) {
			const d = declarationOf(s);
			if (d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration') seenProcedure = true;
			else if (seenProcedure && isDeclaration(d)) moved.add(s);
		}
		for (const s of moved) {
			this.ctx.substitute(
				s,
				'VBA declares module variables before its procedures: this declaration is written at the top',
			);
			write(s, true);
		}
		return moved;
	}

	/** Whether the module needs an initialiser (decided before any procedure is written). */
	prepare(body: readonly B.Statement[]): void {
		if (!this.ctx.handwritten || this.ctx.isClass) return;
		const needs = body.some((s) => {
			const d = declarationOf(s);
			return (
				d.type === 'VariableDeclaration' &&
				d.declarations.some(
					(v) =>
						v.init &&
						!this.isModuleConstant(d, v) &&
						!isDefault(v.init, declaredType(v, this.st.x), this.st.x),
				)
			);
		});
		const { info, program, generated } = this.ctx;
		const shared = program.uses.isCalled(info);
		if (!needs && !shared) return;
		this.names = generated.initialiser(info.name);
		this.visibility = shared ? 'Public' : 'Private';
		this.ctx.moduleInit = this.names;
		this.ctx.writer.line(`${this.visibility} ${this.names.flag} As Boolean`);
	}

	/** Whether a module-level declarator is written as constants (a `Const`, or a const object's). */
	isModuleConstant(d: B.VariableDeclaration, v: B.VariableDeclarator): boolean {
		if (d.kind !== 'const' || !v.init) return false;
		if (isConstant(v.init, this.st.x)) return true;
		return this.constObject(v) !== null;
	}

	/** `const Limits = { max: 10, name: 'x' }`: its properties, when every value is a constant. */
	private constObject(v: B.VariableDeclarator): B.ObjectProperty[] | null {
		const o = v.init;
		if (o?.type !== 'ObjectExpression' || o.properties.length === 0 || v.id.type !== 'Identifier')
			return null;
		const props: B.ObjectProperty[] = [];
		for (const p of o.properties) {
			if (p.type !== 'ObjectProperty' || p.computed || p.key.type !== 'Identifier') return null;
			if (!isConstant(p.value, this.st.x)) return null;
			props.push(p);
		}
		// Only an object read property by property (`Limits.max`) is its constants; one used as a
		// value (walked, indexed, passed) is a Dictionary like any other object.
		const { info, program } = this.ctx;
		if (program.uses.isUsed(info, v.id.name)) return null;
		const keys = new Set(props.map((p) => (p.key as B.Identifier).name));
		const body = this.ctx.info.source.program?.body ?? [];
		if (isStoredInto(body, v.id.name)) return null;
		return onlyMembers(body, v.id.name, keys, v.id) ? props : null;
	}

	/** Writes a const object as one constant per property; returns whether it did. */
	constants(v: B.VariableDeclarator, visibility: string): string[] | null {
		if (!this.ctx.handwritten) return null;
		const props = this.constObject(v);
		if (!props || v.id.type !== 'Identifier') return null;
		const object = v.id.name;
		const map = new Map<string, string>();
		const lines = props.map((p) => {
			const key = (p.key as B.Identifier).name;
			const name = this.ctx.names.fresh(vbaIdentifier(`${object}_${key}`));
			map.set(key, name);
			return `${visibility} Const ${name} = ${this.st.x.text(p.value as B.Expression)}`;
		});
		this.ctx.constObjects.set(object.toLowerCase(), map);
		this.ctx.substitute(
			v,
			'A const object of constants is one constant per property (Limits.max is Limits_max)',
		);
		return lines;
	}

	/** A module variable whose value the initialiser sets. */
	add(target: string, value: B.Expression, type: VbaType | null, node: B.Node): void {
		if (!this.names) return;
		this.initials.push({ target, value, type, node });
		this.ctx.substitute(
			node,
			`A module variable cannot have an initial value in VBA: ${this.names.sub} sets it, and each procedure of the module calls it first`,
		);
	}

	/** The initialiser procedure, after the module's own. */
	finish(): void {
		const w = this.ctx.writer;
		for (const { name, scope, value } of this.computed) {
			w.blank();
			this.ctx.procedures.push({ name, kind: 'Function', scope });
			w.line(`${scope} Function ${name}() As String`);
			w.nested(() => w.line(`${name} = ${value}`));
			w.line('End Function');
		}
		if (!this.names) return;
		const st = this.st;
		w.blank();
		this.ctx.procedures.push({ name: this.names.sub, kind: 'Sub', scope: this.visibility });
		w.line(`${this.visibility} Sub ${this.names.sub}()`);
		w.nested(() => {
			st.emit(`${this.names?.flag} = True`);
			// What a file imports has its values before the file's own are made, as in JavaScript.
			for (const line of otherInitialisers(this.ctx)) st.emit(line);
			// In the order of the file, not that of the declarations.
			const place = this.places();
			const at = (i: Initial): number => place.get(i.node) ?? 0;
			for (const i of [...this.initials].sort((a, b) => at(a) - at(b)))
				st.emit(st.x.store(i.target, i.value, st.x.text(i.value), i.type));
			st.flush();
		});
		w.line('End Sub');
	}

	private places(): Map<B.Node, number> {
		const out = new Map<B.Node, number>();
		for (const s of this.ctx.info.source.program?.body ?? []) {
			const d = declarationOf(s);
			if (d.type === 'VariableDeclaration') for (const v of d.declarations) out.set(v, out.size);
		}
		return out;
	}

	/** An enum of other values than a Long's: one constant per member. */
	constantEnum(s: B.Statement, d: B.TSEnumDeclaration, visibility: string): boolean {
		const found = this.ctx.program.constantEnums.get(d.id.name.toLowerCase());
		if (!found) return false;
		const as = found.type.name === 'Double' ? ' As Double' : '';
		const scope = visibility === 'Private' ? 'Private' : 'Public';
		this.ctx.substitute(
			d,
			'An enum of text, or of numbers no Long can hold, is one constant per member (Color.Red is Color_Red)',
		);
		const lines = d.members.flatMap((m) => {
			const key = m.id.type === 'Identifier' ? m.id.name : m.id.value;
			const name = found.names.get(key) ?? key;
			const value = m.initializer ? this.st.x.text(m.initializer) : '0';
			if (/\b(?:ChrW?|Unescape)\(/.test(value.replace(/"[^"]*"/g, ''))) {
				this.computed.push({ name, scope, value });
				return [];
			}
			return `${visibility} Const ${name}${as} = ${value}`;
		});
		this.st.line(s, ...lines);
		return true;
	}
}
