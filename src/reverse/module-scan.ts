// What the module writer learns from a file before writing it: the translator's hoisted statics
// and the functions it wrote for TypeScript's sake (left out), a record's factory (the bounds of
// its array fields), the names used as values (functions that must be Public), and in a class the
// hoisted statics of its methods and the fields whose events it hooks.
import type * as B from '@babel/types';
import type { StaticLocal } from './procedure-spec';
import { declarationOf, type ProgramInfo } from './program-info';

const lower = (s: string): string => s.toLowerCase();

/** The type annotation of a declared name, if any. */
export const annotationOf = (n: B.Node): B.TSType | null =>
	'typeAnnotation' in n && n.typeAnnotation?.type === 'TSTypeAnnotation'
		? n.typeAnnotation.typeAnnotation
		: null;

/** `autoNew(() => new Score())`: the cell of a variable declared As New. */
const isAutoNew = (n: B.Node | null | undefined): n is B.CallExpression =>
	n?.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'autoNew';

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

/** The translator's hoisted statics: `let F_x` right before `function F`. */
export function translatorStatics(body: readonly B.Statement[]): {
	hidden: Set<B.Statement>;
	of: Map<B.Statement, StaticLocal[]>;
} {
	const hidden = new Set<B.Statement>();
	const of = new Map<B.Statement, StaticLocal[]>();
	body.forEach((s, i) => {
		const f = declarationOf(s);
		if (f.type !== 'FunctionDeclaration' || !f.id) return;
		const prefix = `${f.id.name}_`;
		const found: StaticLocal[] = [];
		for (let j = i - 1; j >= 0; j--) {
			const v = body[j] as B.Statement;
			if (
				v.type !== 'VariableDeclaration' ||
				(v.kind !== 'let' && !v.declarations.every((d) => isAutoNew(d.init))) ||
				!v.declarations.every((d) => d.id.type === 'Identifier' && d.id.name.startsWith(prefix))
			)
				break;
			const locals = v.declarations.map((d) => ({
				name: (d.id as B.Identifier).name,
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
	if (/^new[A-Z_]/.test(name) && program.records.has(lower(name.slice(3)))) return true;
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

/** What the `newX()` factory of record `X` says of its fields. */
export interface RecordFactory {
	/** The initial values, which hold the bounds of array fields. */
	readonly initial: B.ObjectExpression;
	/** The fields declared As New. */
	readonly created: ReadonlySet<string>;
}

const keyName = (p: B.ObjectExpression['properties'][number]): string =>
	p.type === 'ObjectProperty' && p.key.type === 'Identifier' ? p.key.name : '';

/** The `newX()` factory of record `X`. */
export function recordFactory(body: readonly B.Statement[], name: string): RecordFactory | null {
	for (const s of body) {
		const f = declarationOf(s);
		if (f.type !== 'FunctionDeclaration' || f.id?.name !== `new${name}`) continue;
		const r = f.body.body.find((x): x is B.ReturnStatement => x.type === 'ReturnStatement');
		const made = r?.argument;
		if (made?.type === 'ObjectExpression') return { initial: made, created: new Set() };
		if (made?.type !== 'CallExpression') continue;
		// `autoFields({ ... }, { c: () => new Collection() })`
		const [initial, create] = made.arguments;
		if (initial?.type === 'ObjectExpression' && create?.type === 'ObjectExpression')
			return { initial, created: new Set(create.properties.map(keyName)) };
	}
	return null;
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
export function staticFields(d: B.ClassDeclaration): {
	hidden: Set<B.Node>;
	of: Map<B.Node, StaticLocal[]>;
} {
	const hidden = new Set<B.Node>();
	const of = new Map<B.Node, StaticLocal[]>();
	const members = d.body.body;
	const accessors = newFields(d).hidden;
	members.forEach((m, i) => {
		if (m.type !== 'ClassMethod' || m.key.type !== 'Identifier' || accessors.has(m)) return;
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
			found.unshift({ name: f.key.name, type: annotationOf(f), init: f.value ?? null });
			hidden.add(f);
		}
		if (found.length > 0) of.set(m, found);
	});
	return { hidden, of };
}
