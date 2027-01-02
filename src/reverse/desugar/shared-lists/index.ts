// Arrays that a program has under two names and changes, where nothing written beside the change can
// show it to the other name (aliases/): a function kept for later holds the list, say. VBA copies
// arrays and shares objects, so such an array lives in an object of a small class, and everything
// that can hold the array holds that object: `new SharedList([])`, whose `items` is the array. What
// the program does with it goes to `items` when it is written (substitutes/held-collections.ts).
import type * as B from '@babel/types';
import { annotationOf } from '../annotations';
import { plain } from '../../array-changes';
import { declared, type Project } from '../files';
import { exported, find, id, isFunction, rewrite, typed } from '../rewrite';
import { code } from '../steps/code';
import { support } from '../support-call';
import type { Cell } from './cell';
import { listsThemselves } from './itself';
import { changedLater } from './kept';
import { fieldName } from './patterns';
import { Places } from './places';
import { FIELD } from './field';
import { ListTypes } from './types';
import { sayUses } from './uses';

/** `typeof x`, `Array.isArray(x)`: what it is given may be something else. */
const isAsked = (n: B.Node): boolean =>
	(n.type === 'UnaryExpression' && n.operator === 'typeof') ||
	(n.type === 'CallExpression' &&
		n.callee.type === 'MemberExpression' &&
		n.callee.property.type === 'Identifier' &&
		n.callee.property.name === 'isArray');

/** The changes that nothing else shows, by where they are; `all` for every array that changes. */
export type Unshown = ReadonlySet<string> | 'all';

/** Where a change is, the same each time the files are read. */
export const placeOf = (fileName: string, n: B.Node): string =>
	`${fileName}:${n.loc?.start.line}:${n.loc?.start.column}`;

const HOLDERS = /^(?:Map|WeakMap|Set|WeakSet|Array|Record|Promise|String|Date|RegExp|Error)$/;

/** Whether a comparison is of a variable whose type is a type parameter: anything can be in it. */
function isGeneric(project: Project, places: Places, n: B.Node): boolean {
	if (n.type !== 'BinaryExpression') return false;
	const parameters = new Set(
		project.files.flatMap(({ program }) =>
			find(program, (x): x is B.TSTypeParameter => x.type === 'TSTypeParameter').map((x) =>
				typeof x.name === 'string' ? x.name : (x.name as B.Identifier).name,
			),
		),
	);
	const isNamed = (t: B.Node | null | undefined): boolean =>
		t?.type === 'TSUnionType'
			? t.types.some(isNamed)
			: t?.type === 'TSTypeReference' &&
				t.typeName.type === 'Identifier' &&
				parameters.has(t.typeName.name);
	/** What a value is declared as; for a variable that says nothing, what it starts with. */
	const typeOf = (e: B.Node, depth = 0): B.Node | null => {
		if (depth > 4) return null;
		const at = plain(e);
		if (at.type === 'Identifier') {
			const from = places.binding(at)?.node;
			const own = from?.type === 'VariableDeclarator' ? from.id : from;
			const t = annotationOf(own?.type === 'AssignmentPattern' ? own.left : own);
			if (t || from?.type !== 'VariableDeclarator' || from.id.type !== 'Identifier')
				return t ?? null;
			return from.init ? typeOf(from.init, depth + 1) : null;
		}
		if (at.type === 'CallExpression') {
			const f = typeOf(at.callee, depth + 1);
			return f?.type === 'TSFunctionType' ? (f.typeAnnotation?.typeAnnotation ?? null) : null;
		}
		return null;
	};
	return [n.left, n.right].some((side) => isNamed(typeOf(side)));
}

/** `key.slice(0, 2)`, `a.concat(b)`: of a text these give a text. */
const isCut = (n: B.Node): boolean =>
	n.type === 'CallExpression' &&
	n.callee.type === 'MemberExpression' &&
	n.callee.property.type === 'Identifier' &&
	/^(?:slice|concat)$/.test(n.callee.property.name);

/** Whether what looks like an array is a text, as texts are all that else is there. */
const isText = ({ root }: Cell): boolean => root.isMixed && [...root.made].every(isCut);

/** The arrays to share: those that the given changes are of. */
function cellsOf(
	project: Project,
	places: Places,
	unshown: Unshown | null,
	/** Gets those that values without a type hold. */
	untyped: Set<Cell>,
): Set<Cell> {
	const wanted = new Set<B.Node>();
	const later = changedLater(project, places);
	const known = new Map<B.Node, readonly Cell[]>(places.compared);
	for (const [n, { cell }] of places.changes) known.set(n, [cell]);
	if (unshown && unshown !== 'all')
		for (const { fileName, program } of project.files)
			for (const n of known.keys())
				if (unshown.has(placeOf(fileName, n)) && find(program, (x): x is B.Node => x === n).length)
					wanted.add(n);
	const cells = new Set<Cell>();
	const add = (cell: Cell): void => {
		if (cell.root.made.size && !cell.isPlain && !isText(cell)) cells.add(cell.root);
	};
	for (const [n, all] of known)
		if (unshown && (wanted.size ? wanted.has(n) : places.changes.has(n))) all.forEach(add);
	later.forEach(add);
	project.changesLater = [...later].some((c) => c.root.made.size > 0 && !c.isPlain);
	// `x !== last` of values without a type that says so: VBA has nothing to tell two arrays apart.
	for (const [n, all] of places.compared)
		if (all.every((c) => c.root.made.size && !c.isPlain) && isGeneric(project, places, n))
			for (const c of all) {
				add(c);
				untyped.add(c.root);
			}
	return cells;
}

/** Gives the shared arrays of a program an object to live in; the name of its class, or null. */
export function sharedLists(project: Project, unshown: Unshown | null): string | null {
	const places = new Places(project);
	const untyped = new Set<Cell>();
	const cells = cellsOf(project, places, unshown, untyped);
	const [home] = project.files;
	if (!cells.size || !home) return null;
	const name = project.names.fresh('SharedList');
	const own = new Set<string>();
	for (const { program } of project.files)
		for (const s of program.body) {
			const d = declared(s) as { id?: B.Node | null };
			if (d.id?.type === 'Identifier') own.add(d.id.name);
		}
	const types = new ListTypes(
		name,
		cells,
		(alias) => project.aliasNamed(alias),
		(type) => own.has(type) || HOLDERS.test(type),
	);
	/** Plain JavaScript, where nothing else says what a parameter gets. */
	const isOpen = project.files.some((f) => f.untyped);
	const programs = project.files.map((f) => f.program);
	for (const p of programs) for (const n of find(p, (_): _ is B.Node => true)) annotate(n);
	for (const f of project.files) if (f.untyped) sayUses(f.program, places, types);
	for (const p of programs)
		listsThemselves(p, (on) => {
			const { root } = places.of(on);
			return cells.has(root) && !root.made.has(plain(on));
		});
	const made = new Map<B.Node, Cell>();
	for (const cell of cells)
		for (const n of cell.made) {
			const isOfText =
				isCut(n) && places.isText(((n as B.CallExpression).callee as B.MemberExpression).object);
			if (!isOfText) made.set(n, cell);
		}
	for (const file of project.files) {
		let uses = false;
		rewrite(file.program, (n) => {
			const copied = places.copies.get(n);
			if (copied) return Object.assign(support('JsonCopy', [copied]), { loc: n.loc });
			const cell = made.get(n);
			if (!cell) return undefined;
			made.delete(n);
			uses = true;
			return {
				type: 'NewExpression',
				callee: id(name),
				arguments: [n],
				typeParameters: {
					type: 'TSTypeParameterInstantiation',
					params: [types.itemOf(cell, isOpen)],
				},
				loc: n.loc,
			} as unknown as B.NewExpression;
		});
		uses ||=
			find(file.program, (n): n is B.Node => n.type === 'Identifier' && n.name === name).length > 0;
		if (uses) project.share(home, file, [name]);
	}
	const [cls] = code(
		`class $cls<T> { ${FIELD}: T[]; constructor(${FIELD}: T[]) { this.${FIELD} = ${FIELD}; } }`,
		{ cls: name },
	);
	const node = cls as B.ClassDeclaration;
	home.program.body.push(project.files.length > 1 ? exported(node) : node);
	return name;

	/** Whether a function inside the one that declares a variable uses it. */
	function isCaptured(name: B.Identifier): boolean {
		const b = places.binding(name);
		return !!b && b.fn !== null && b.uses.some((u) => u.fns[0] !== b.fn);
	}

	/** Whether an array is changed through the name of a parameter itself. */
	function isChanged(name: B.Identifier): boolean {
		const b = places.binding(name);
		return !!b && [...places.changes.values()].some((c) => places.binding(c.array) === b);
	}

	/** Says what a name of plain JavaScript holds, if shared arrays are in it and it is not asked. */
	function say(name: B.Identifier, cell: Cell, maybe = false): void {
		if (places.isText(name)) return;
		const t = types.found(cell);
		const b = places.binding(name);
		if (!types.isOfShared(t) || !b || b.uses.some((u) => isAsked(u.parent))) return;
		const none = { type: 'TSUndefinedKeyword' } as B.TSType;
		const all = { type: 'TSUnionType', types: [t, none] } as B.TSUnionType;
		name.typeAnnotation = typed(maybe ? all : t);
	}

	/** Writes the types a node gives to what holds a shared array. */
	function annotate(n: B.Node): void {
		if (isFunction(n)) {
			const cell = places.function(n);
			if (n.returnType?.type === 'TSTypeAnnotation')
				n.returnType.typeAnnotation = types.write(n.returnType.typeAnnotation, cell.result);
			n.params.forEach((p, i) => {
				if (p.type === 'RestElement') {
					const list = p.argument.type === 'Identifier' ? places.variable(p.argument) : null;
					if (list) types.annotate(p, list);
					return;
				}
				const at = p.type === 'TSParameterProperty' ? p.parameter : p;
				const target = at.type === 'AssignmentPattern' ? at.left : at;
				if (target.type !== 'Identifier') return;
				const given = cell.parameter(i);
				if (target.typeAnnotation) types.annotate(target, given);
				else if (isOpen) say(target, given);
				else if (untyped.has(given.root) && !given.root.isObject)
					target.typeAnnotation = typed(types.list(given));
				// (What is joined here may be more than what comes in, so only what has to be a list.)
				else if (!given.root.isObject && types.isShared(given) && isChanged(target))
					target.typeAnnotation = typed(types.maybeList(given));
			});
			return;
		}
		switch (n.type) {
			case 'VariableDeclarator':
				if (n.id.type === 'Identifier') {
					const cell = places.variable(n.id);
					if (!cell) return;
					if (n.id.typeAnnotation) types.annotate(n.id, cell);
					else if (isOpen) say(n.id, cell, true);
					// (Fields of one name are one place, so an object can be there as well.)
					else if (n.init && !cell.root.isObject && isCaptured(n.id) && types.isShared(cell))
						n.id.typeAnnotation = typed(types.maybeList(cell));
				}
				return;
			case 'ClassProperty':
			case 'ClassPrivateProperty':
			case 'TSPropertySignature': {
				const field = fieldName(n.key, (n as { computed?: boolean }).computed);
				if (field !== null) types.annotate(n, places.field(field, n.key));
				return;
			}
			case 'TSMethodSignature': {
				const field = fieldName(n.key, n.computed);
				if (field === null) return;
				const cell = places.field(field);
				n.parameters.forEach((p, i) => types.annotate(p, cell.parameter(i)));
				types.annotate(n, cell.result);
				return;
			}
			case 'TSAsExpression':
			case 'TSSatisfiesExpression':
			case 'TSTypeAssertion':
				n.typeAnnotation = types.write(n.typeAnnotation, places.of(n.expression));
				return;
			case 'NewExpression':
			case 'CallExpression': {
				const { typeParameters } = n as { typeParameters?: B.TSTypeParameterInstantiation | null };
				const at = (typeParameters?.params.length ?? 0) - 1;
				const last = typeParameters?.params[at];
				if (!last || typeParameters?.type !== 'TSTypeParameterInstantiation') return;
				const isHolder = n.type === 'NewExpression';
				typeParameters.params[at] = types.write(last, isHolder ? places.of(n).item : places.of(n));
			}
		}
	}
}
