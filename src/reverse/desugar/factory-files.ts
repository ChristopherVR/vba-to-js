// What a class factory (see class-factories.ts) is in its file: the names that the file exports, and
// what is left of it once every call of it stands for what it makes.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isMember, memberName, nameOf } from './constructor-bodies';
import type { Written } from './factory-calls';
import { declared, type HandFile } from './files';
import { find, isFunction, rewrite } from './rewrite';
import { Bindings, patternNames } from './steps/bindings';

const isNamed = (n: B.Node): n is B.Identifier => n.type === 'Identifier';

/** `App.Model.extend` as text, when all its parts are names. */
export function pathOf(e: B.Node | null | undefined): string | null {
	if (!isMember(e)) return nameOf(e);
	const [from, name] = [pathOf(e.object), e.computed ? null : memberName(e)];
	return from && name && name !== 'prototype' ? `${from}.${name}` : null;
}

const isOwn = (n: B.Node): boolean => !isFunction(n) || n.type === 'ArrowFunctionExpression';

/** Whether a function ends with a class that it made, and leaves nowhere else. */
export function isFactory(f: B.Node | null | undefined): f is Written {
	if (!f || !isFunction(f) || f.async || f.generator || f.body.type !== 'BlockStatement')
		return false;
	const last = f.body.body.at(-1);
	const given = last?.type === 'ReturnStatement' && last.argument ? plain(last.argument) : null;
	const name = given?.type === 'ClassExpression' ? '' : nameOf(given);
	const isReturn = (n: B.Node): n is B.Node => n.type === 'ReturnStatement';
	if (name === null || find(f.body, isReturn, isOwn).length !== 1) return false;
	const cls =
		given?.type === 'ClassExpression'
			? given
			: f.body.body.find(
					(s): s is B.ClassDeclaration => s.type === 'ClassDeclaration' && s.id?.name === name,
				);
	// (`(Base) => class extends Base { ... }` is a mixin: see mixins.ts.)
	const isMixin = f.params.length === 1 && nameOf(cls?.superClass) === nameOf(f.params[0]);
	if (cls) return !isMixin;
	const isGiven = f.params.some((p) => nameOf(p) === name);
	const isMade =
		isGiven ||
		f.body.body.some((s) =>
			s.type === 'VariableDeclaration'
				? s.declarations.some((v) => nameOf(v.id) === name)
				: s.type === 'FunctionDeclaration' && s.id?.name === name,
		);
	const isPrototype = (n: B.Node): n is B.Node =>
		isMember(n) && memberName(n) === 'prototype' && nameOf(n.object) === name;
	// (A function that stores into `this` makes objects too, without a prototype of its own.)
	const maker = f.body.body
		.flatMap((s) => (s.type === 'VariableDeclaration' ? s.declarations : []))
		.find((v) => nameOf(v.id) === name)?.init;
	const isStore = (n: B.Node): n is B.Node =>
		n.type === 'AssignmentExpression' &&
		isMember(n.left) &&
		n.left.object.type === 'ThisExpression';
	const isMaker =
		maker?.type === 'FunctionExpression' &&
		find(maker.body, isStore, (n) => !isFunction(n)).length > 0;
	return isMade && (isMaker || find(f.body, isPrototype).length > 0);
}

/** What a file exports, with the names that it has in the file. */
export function exportsOf(program: B.Program): Map<string, string> {
	const out = new Map<string, string>();
	for (const s of program.body) {
		if (s.type === 'ExportDefaultDeclaration') {
			const d = s.declaration;
			const name = nameOf(d) ?? nameOf((d as B.FunctionDeclaration).id);
			if (name) out.set('default', name);
		}
		if (s.type !== 'ExportNamedDeclaration' || s.source) continue;
		for (const x of s.specifiers)
			if (x.type === 'ExportSpecifier') out.set(nameOf(x.exported) ?? '', x.local.name);
		const d = s.declaration;
		if (d?.type === 'VariableDeclaration')
			for (const v of d.declarations)
				for (const { name } of patternNames(v.id)) out.set(name, name);
		else if (d && 'id' in d && d.id?.type === 'Identifier') out.set(d.id.name, d.id.name);
	}
	return out;
}

/** Whether a function uses nothing that its file declares, so that it means the same in another. */
export function standsAnywhere(f: B.Node, program: B.Program): boolean {
	const inside = new Set<B.Node>(find(f, isNamed));
	return [...new Bindings(program).all()].every(
		(b) => !!b.fn || !b.uses.some((u) => inside.has(u.id)),
	);
}

/** Takes declarations out of a file, and then the variables that only they used. */
export function tidied(
	program: B.Program,
	definitions: ReadonlySet<B.Node>,
	inside: ReadonlySet<string>,
): void {
	const drop = (isGone: (x: B.Node) => boolean): void => {
		program.body = program.body.flatMap((s) => {
			const d = declared(s);
			if (isGone(s) || isGone(d)) return [];
			if (d.type === 'ClassDeclaration') d.body.body = d.body.body.filter((m) => !isGone(m));
			if (d.type !== 'VariableDeclaration') return [s];
			for (const { init } of d.declarations)
				if (init?.type === 'ObjectExpression')
					init.properties = init.properties.filter((p) => !isGone(p));
			d.declarations = d.declarations.filter((v) => !isGone(v));
			return d.declarations.length ? [s] : [];
		});
	};
	drop((x) => definitions.has(x));
	const uses = new Map<string, number>();
	for (const n of find(program, isNamed)) uses.set(n.name, (uses.get(n.name) ?? 0) + 1);
	drop((x) => {
		if (x.type !== 'VariableDeclarator' && x.type !== 'FunctionDeclaration') return false;
		const name = nameOf(x.id) ?? '';
		return inside.has(name) && uses.get(name) === 1;
	});
}

/** Takes names that a file no longer has out of its exports, and out of the imports of them. */
export function unshared(files: readonly HandFile[]): void {
	for (const { program } of files) {
		const has = new Set(
			program.body.flatMap((s) => {
				if (s.type === 'ImportDeclaration') return s.specifiers.map((x) => x.local.name);
				const d = declared(s);
				if (d.type === 'VariableDeclaration')
					return d.declarations.flatMap((v) => patternNames(v.id).map((n) => n.name));
				return nameOf((d as { id?: B.Node | null }).id) ?? [];
			}),
		);
		program.body = program.body.filter((s) => {
			if (s.type !== 'ExportNamedDeclaration' || s.declaration || s.source) return true;
			const { length } = s.specifiers;
			s.specifiers = s.specifiers.filter(
				(x) => x.type !== 'ExportSpecifier' || has.has(x.local.name),
			);
			return s.specifiers.length > 0 || length === 0;
		});
	}
}

/** The variables that something changes after they are declared. */
export function writtenIn(program: B.Program): Set<string> {
	const out = new Set<string>();
	rewrite(program, (n, parent, key) => {
		const isStored =
			(key === 'left' && /^(?:Assignment|For)/.test(parent?.type ?? '')) ||
			parent?.type === 'UpdateExpression';
		if (isStored) for (const { name } of patternNames(n)) out.add(name);
	});
	return out;
}
