// A function expression with a name that it calls itself by, as in `(function go(i) { go(i + 1); })(0)`:
// the name is known only inside, where VBA has no such place. The function is declared just before
// the statement that it stands in.
import type * as B from '@babel/types';
import type { NameAllocator } from '../names-alloc';
import { Parents } from '../parents';
import type { HandFile } from './files';
import { block, find, giveBack, id, isFunction, keyName, rewrite } from './rewrite';
import { patternNames } from './steps/bindings';

type Named = B.FunctionExpression & { id: B.Identifier };

const isNamed = (n: B.Node): n is Named => n.type === 'FunctionExpression' && !!n.id;

export function namedFunctions(files: readonly HandFile[], names: NameAllocator): void {
	for (const { program } of files) {
		const all = find(program, isNamed);
		if (!all.length) continue;
		const parents = new Parents([program]);
		for (const f of all) {
			const own = uses(f);
			const around = parents.of(f);
			const isKnown =
				around?.type === 'VariableDeclarator' &&
				around.id.type === 'Identifier' &&
				around.id.name === f.id.name;
			if (!own.length || isKnown) {
				(f as B.FunctionExpression).id = null;
				continue;
			}
			// (A method that is called by another name too needs its own `this`.)
			if (!around || isOnPrototype(around) || usesThis(f)) continue;
			const place = placeOf(f, parents);
			if (!place) continue;
			const { name } = f.id;
			const isMet = (n: B.Node): n is B.Identifier => n.type === 'Identifier' && n.name === name;
			const isAlone = find(program, isMet).length === find(f, isMet).length;
			const to = isAlone ? name : names.fresh(name);
			for (const n of own) n.name = to;
			// (The body of an arrow function is a statement of its own by now.)
			const isBody = around.type === 'ArrowFunctionExpression' && around.body !== f;
			replaceIn(isBody ? place.at : around, f, { ...id(to), loc: f.loc ?? null } as B.Node);
			const made = { ...f, type: 'FunctionDeclaration', id: id(to) };
			place.list.splice(place.list.indexOf(place.at), 0, made as unknown as B.Statement);
		}
	}
}

/** Where a function means itself by its name; none where it declares the name again. */
function uses(f: Named): B.Identifier[] {
	const { name } = f.id;
	const out: B.Identifier[] = [];
	let isHidden = f.params.some((p) => patternNames(p).some((n) => n.name === name));
	rewrite(f, (n, parent, key) => {
		if (isFunction(n) && n.params.some((p) => patternNames(p).some((x) => x.name === name)))
			return false;
		const isOwn =
			(n.type === 'VariableDeclarator' && patternNames(n.id).some((x) => x.name === name)) ||
			(n.type === 'FunctionDeclaration' && n.id?.name === name);
		if (isOwn) isHidden = true;
		if (n.type === 'ObjectProperty' && n.shorthand && keyName(n) === name) {
			n.shorthand = false;
			n.key = id(name);
		}
		const isKey =
			/^(?:property|key|label)$/.test(key) && !(parent as { computed?: boolean }).computed;
		if (n.type === 'Identifier' && n.name === name && !isKey && n !== f.id) out.push(n);
		return undefined;
	});
	return isHidden ? [] : out;
}

const usesThis = (f: B.FunctionExpression): boolean =>
	find(
		f.body,
		(n): n is B.ThisExpression => n.type === 'ThisExpression',
		(n) => !isFunction(n) || n.type === 'ArrowFunctionExpression',
	).length > 0;

/** `Box.prototype.walk = function walk() {}`. */
const isOnPrototype = (n: B.Node): boolean =>
	n.type === 'AssignmentExpression' &&
	n.left.type === 'MemberExpression' &&
	n.left.object.type === 'MemberExpression' &&
	keyName({ key: n.left.object.property } as B.Node) === 'prototype';

interface Place {
	readonly list: B.Statement[];
	readonly at: B.Statement;
}

/** The statement that a function stands in, with the list it is one of. */
function placeOf(f: B.Node, parents: Parents): Place | null {
	let at = f;
	for (let p = parents.of(at); p; at = p, p = parents.of(at)) {
		const list =
			p.type === 'SwitchCase'
				? p.consequent
				: Array.isArray((p as B.Program).body)
					? (p as B.Program).body
					: null;
		if (p.type === 'ClassBody') return null;
		if (list?.includes(at as B.Statement)) return { list, at: at as B.Statement };
		if (p.type === 'ArrowFunctionExpression' && p.body === at) {
			const given = giveBack(at as B.Expression) as B.Statement;
			const body = block([given]);
			p.body = body;
			p.expression = false;
			return { list: body.body, at: given };
		}
		if (isFunction(p)) return null;
		if (/^(?:For|ForIn|ForOf|While|DoWhile)Statement$/.test(p.type)) {
			const loop = p as B.ForStatement;
			if (loop.body !== at) return null;
			const body = block([at as B.Statement]);
			loop.body = body;
			return { list: body.body, at: at as B.Statement };
		}
	}
	return null;
}

/** Puts a node where another one stands. */
function replaceIn(parent: B.Node, from: B.Node, to: B.Node): void {
	const slots = parent as unknown as Record<string, unknown>;
	for (const [key, v] of Object.entries(slots))
		if (v === from) slots[key] = to;
		else if (Array.isArray(v) && v.includes(from)) v[v.indexOf(from)] = to;
}
