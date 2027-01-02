// What the module writer learns from a file before writing it: the translator's hoisted statics
// and the functions it wrote for TypeScript's sake (left out), a record's factory (the bounds of
// its array fields), the names used as values (functions that must be Public), and in a class the
// hoisted statics of its methods and the fields whose events it hooks.
import type * as B from '@babel/types';
import { find } from './desugar/rewrite';
import type { StaticLocal } from './procedure-spec';
import { declarationOf, type ProgramInfo } from './program-info';
import { factoryRecord } from './record-factory';

const lower = (s: string): string => s.toLowerCase();

/** The type annotation of a declared name, if any. */
export const annotationOf = (n: B.Node): B.TSType | null =>
	'typeAnnotation' in n && n.typeAnnotation?.type === 'TSTypeAnnotation'
		? n.typeAnnotation.typeAnnotation
		: null;

/** `autoNew(() => new Score())`: the cell of a variable declared As New. */
const isAutoNew = (n: B.Node | null | undefined): n is B.CallExpression =>
	n?.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'autoNew';

/** The cells that are constants: of a variable declared As New, and of an undeclared name. */
const isCell = (n: B.Node | null | undefined): boolean =>
	n?.type === 'CallExpression' &&
	n.callee.type === 'Identifier' &&
	/^(autoNew|basicLocal)$/.test(n.callee.name);

/** A class field declared As New: its private cell, and the accessors that stand for its name. */
export interface NewField {
	readonly name: string;
	readonly isPrivate: boolean;
}

/** The translator's As New fields, by their cell, and the accessors that go with them. */
export function newFields(d: B.ClassDeclaration): {
	hidden: Set<B.Node>;
	of: Map<B.Node, NewField>;
} {
	const hidden = new Set<B.Node>();
	const of = new Map<B.Node, NewField>();
	const members = d.body.body;
	members.forEach((cell, i) => {
		if (cell.type !== 'ClassProperty' || cell.key.type !== 'Identifier' || !isAutoNew(cell.value))
			return;
		const [get, set] = members.slice(i + 1, i + 3);
		if (
			get?.type !== 'ClassMethod' ||
			get.kind !== 'get' ||
			get.key.type !== 'Identifier' ||
			!cell.key.name.startsWith(`${get.key.name}_new`) ||
			set?.type !== 'ClassMethod' ||
			set.kind !== 'set' ||
			set.key.type !== 'Identifier' ||
			set.key.name !== get.key.name
		)
			return;
		hidden.add(get).add(set);
		of.set(cell, { name: get.key.name, isPrivate: get.accessibility === 'private' });
	});
	return { hidden, of };
}

/**
 * What tells the name of a Static local in a hoisted name: the procedure's own before it, where a
 * Property procedure can be `get_X`, and a member of an interface `IShape_X`.
 */
function staticNamer(
	key: string,
	interfaces: readonly string[] = [],
): (name: string) => string | null {
	const bare = key.replace(/^(?:get|let|set)_/, '');
	const owners = new Set([
		key,
		bare,
		bare.replace('$', '_'),
		...interfaces.map((i) => `${i}_${bare}`),
	]);
	const prefixes = [...owners]
		.flatMap((o) => ['', 'get_', 'let_', 'set_'].map((access) => `${access}${o}_`))
		.sort((a, b) => b.length - a.length);
	return (name) => {
		const prefix = prefixes.find((p) => name.startsWith(p) && name.length > p.length);
		return prefix === undefined ? null : name.slice(prefix.length);
	};
}

/** Whether a name stands outside its procedure and its own declaration: then it is no Static local. */
function usedElsewhere(
	body: readonly B.Node[],
): (name: string, procedure: B.Node, declaration: B.Node) => boolean {
	let users: Map<string, Set<B.Node>> | null = null;
	return (name, procedure, declaration) => {
		if (!users) {
			users = new Map();
			for (const part of body)
				for (const n of find(part, (x): x is B.Identifier => x.type === 'Identifier')) {
					const known = users.get(n.name);
					if (known) known.add(part);
					else users.set(n.name, new Set([part]));
				}
		}
		return [...(users.get(name) ?? [])].some((at) => at !== procedure && at !== declaration);
	};
}

/** The translator's hoisted statics: `let F_x` right before `function F`. */
export function translatorStatics(body: readonly B.Statement[]): {
	hidden: Set<B.Statement>;
	of: Map<B.Statement, StaticLocal[]>;
} {
	const hidden = new Set<B.Statement>();
	const of = new Map<B.Statement, StaticLocal[]>();
	const elsewhere = usedElsewhere(body);
	body.forEach((s, i) => {
		const f = declarationOf(s);
		if (f.type !== 'FunctionDeclaration' || !f.id) return;
		const local = staticNamer(f.id.name);
		const found: StaticLocal[] = [];
		for (let j = i - 1; j >= 0; j--) {
			const v = body[j] as B.Statement;
			if (
				v.type !== 'VariableDeclaration' ||
				(v.kind !== 'let' && !v.declarations.every((d) => isCell(d.init))) ||
				!v.declarations.every(
					(d) =>
						d.id.type === 'Identifier' && local(d.id.name) !== null && !elsewhere(d.id.name, s, v),
				)
			)
				break;
			const locals = v.declarations.map((d) => ({
				name: (d.id as B.Identifier).name,
				vbaName: local((d.id as B.Identifier).name) as string,
				type: annotationOf(d.id),
				init: d.init ?? null,
			}));
			found.unshift(...locals);
			hidden.add(v);
		}
		if (found.length > 0) of.set(s, found);
	});
	return { hidden, of };
}

/** Names of the file used other than as a callee (a function passed as a value). */
export function valueNames(program: B.Program | null): Set<string> {
	const out = new Set<string>();
	const callees = new Set<B.Node>();
	const stack: unknown[] = [program];
	for (let budget = 2_000_000; stack.length > 0 && budget > 0; budget--) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as B.Node;
		if (o.type === 'CallExpression') callees.add(o.callee);
		if (o.type === 'Identifier' && !callees.has(o)) out.add(o.name);
		if (o.type === 'FunctionDeclaration' && o.id) callees.add(o.id);
		for (const [k, v] of Object.entries(o))
			if (k !== 'loc' && v && typeof v === 'object') stack.push(v);
	}
	return out;
}

/** A function the translator wrote for TypeScript's sake: a record factory or a setter. */
export function isSynthetic(f: B.FunctionDeclaration, program: ProgramInfo): boolean {
	const name = f.id?.name ?? '';
	const record = factoryRecord(f);
	if (record && program.records.has(lower(record))) return true;
	const setter = /^let_(.+)$/.exec(name);
	const only = f.body.body[0];
	return (
		!!setter &&
		f.body.body.length === 1 &&
		only?.type === 'ExpressionStatement' &&
		only.expression.type === 'AssignmentExpression' &&
		only.expression.left.type === 'Identifier' &&
		only.expression.left.name === setter[1]
	);
}

/** The fields a class hooks events of (`hookEvents(this, 'f', v)`, `watchEvents(this, 'f')`). */
export function hookedFields(d: B.ClassDeclaration): Set<string> {
	const out = new Set<string>();
	const visit = (n: unknown): void => {
		if (!n || typeof n !== 'object') return;
		if (Array.isArray(n)) return n.forEach(visit);
		const node = n as B.Node;
		if (
			'type' in node &&
			node.type === 'CallExpression' &&
			node.callee.type === 'Identifier' &&
			/^(?:vba\d*_)?(hook|watch)Events$/.test(node.callee.name)
		) {
			// `hookEvents` names the variable it stores into, `watchEvents` any number of them.
			const last = node.callee.name.endsWith('hookEvents') ? 2 : undefined;
			for (const name of node.arguments.slice(1, last))
				if (name.type === 'StringLiteral') out.add(name.value);
		}
		for (const [k, v] of Object.entries(node)) if (k !== 'loc') visit(v);
	};
	visit(d.body);
	return out;
}

/** The translator's hoisted statics of methods: `private Tick_n` fields right before `Tick()`. */
export function staticFields(
	d: B.ClassDeclaration,
	isTranslated = true,
): {
	hidden: Set<B.Node>;
	of: Map<B.Node, StaticLocal[]>;
} {
	const hidden = new Set<B.Node>();
	const of = new Map<B.Node, StaticLocal[]>();
	const members = d.body.body;
	if (!isTranslated) return { hidden, of };
	const accessors = newFields(d).hidden;
	const elsewhere = usedElsewhere(members);
	const interfaces = (d.implements ?? []).flatMap((i) =>
		i.type === 'TSExpressionWithTypeArguments' && i.expression.type === 'Identifier'
			? i.expression.name
			: [],
	);
	members.forEach((m, i) => {
		if (m.type !== 'ClassMethod' || m.key.type !== 'Identifier' || accessors.has(m)) return;
		const local = staticNamer(m.key.name, interfaces);
		const found: StaticLocal[] = [];
		for (let j = i - 1; j >= 0; j--) {
			const f = members[j];
			if (f?.type !== 'ClassProperty' || f.key.type !== 'Identifier' || elsewhere(f.key.name, m, f))
				break;
			const vbaName = local(f.key.name);
			if (vbaName === null) break;
			found.unshift({ name: f.key.name, vbaName, type: annotationOf(f), init: f.value ?? null });
			hidden.add(f);
		}
		if (found.length > 0) of.set(m, found);
	});
	return { hidden, of };
}
