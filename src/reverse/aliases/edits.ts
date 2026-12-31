// Writes what shows a change of an array to the other names of it: a statement after the one that
// makes the change, a variable for an argument that VBA would copy, or a loop by index.
import type * as B from '@babel/types';
import {
	block,
	copyOf,
	giveBack,
	id,
	member,
	rewrite,
	run,
	variable,
	type Made,
} from '../desugar/rewrite';
import {
	arrayPattern,
	binaryExpression,
	booleanLiteral,
	breakStatement,
	forStatement,
	ifStatement,
	increment,
	not,
	numericLiteral,
	variableDeclaration,
	variableDeclarator,
} from './build';
import type { NameAllocator } from '../names-alloc';
import { plain, type Change, type Site } from './events';

type Named = Pick<NameAllocator, 'fresh'>;

/** The statements in the place of the one at `site`; false where there is no place for them. */
function replace(site: Site, by: B.Statement[]): boolean {
	const { list, owner, key } = site;
	if (list) {
		const at = list.indexOf(site.statement as B.Statement);
		if (at < 0) return false;
		list.splice(at, 1, ...by);
		return true;
	}
	(owner as unknown as Record<string, B.Node>)[key] = block(by);
	return true;
}

/** Puts statements right after the change, before anything else of the program runs. */
export function insertAfter(site: Site, repairs: readonly B.Statement[], names: Named): boolean {
	const s = site.statement as B.Statement;
	const made = repairs.map((r) => Object.assign(copyOf(r), { from: s.loc ?? null }));
	for (const r of made)
		if (r.type === 'ExpressionStatement') (r.expression as Made).sameArray = true;
	const { part, owner } = site;
	if (!site.list && owner.type === 'ArrowFunctionExpression' && site.key === 'body') {
		const value = id(names.fresh('result'));
		const body = s as unknown as B.Expression;
		owner.body = block([variable('const', value.name, body), ...made, giveBack(copyOf(value))]);
		return true;
	}
	if (part === null) return replace(site, [s, ...made]);
	if (part === 'loop') return false;
	const holder = s as unknown as Record<string, B.Expression>;
	const e = holder[part];
	if (!e) return false;
	const value = names.fresh('result');
	if (s.type === 'WhileStatement') {
		if (part !== 'test') return false;
		const stop = ifStatement(not(id(value)), breakStatement());
		const body = s.body.type === 'BlockStatement' ? s.body.body : [s.body];
		s.test = booleanLiteral(true);
		s.body = block([variable('const', value, e), ...made, stop, ...body]);
		return true;
	}
	if (!/^(?:Return|Throw|If|Switch|ForOf|ForIn)Statement$/.test(s.type)) return false;
	holder[part] = id(value);
	return replace(site, [variable('const', value, e), ...made, s]);
}

/**
 * Changes the array where it is held, not what a call gives: `b.items.push(1)`. A call that does
 * more than give the array stays, in a statement before: `begin(); current.push(1)`.
 */
export function changeInPlace(c: Change, isQuiet: (e: B.Node) => boolean): boolean {
	const { instead, site } = c;
	if (!instead) return false;
	const isDropped = isQuiet(instead.target);
	if (!isDropped && !(site.list && isReceiver(site.statement, instead.target))) return false;
	let done = false;
	rewrite({ type: 'File', program: site.statement } as unknown as B.Node, (n) => {
		if (n !== instead.target) return undefined;
		done = true;
		return copyOf(instead.path);
	});
	if (done && !isDropped) {
		const first = Object.assign(run(instead.target), { from: site.statement.loc ?? null });
		site.list?.splice(site.list.indexOf(site.statement as B.Statement), 0, first);
	}
	return done;
}

/** Whether a statement does nothing before it asks `e` for a method: `e.push(1);`. */
function isReceiver(s: B.Node, e: B.Node): boolean {
	const call = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	const callee = call?.type === 'CallExpression' ? plain(call.callee) : null;
	return callee?.type === 'MemberExpression' && plain(callee.object) === plain(e);
}

const isPath = (e: B.Node): boolean =>
	e.type === 'Identifier' ||
	e.type === 'ThisExpression' ||
	(e.type === 'TSNonNullExpression' && isPath(e.expression)) ||
	(e.type === 'MemberExpression' &&
		isPath(e.object) &&
		(!e.computed || /Literal$|^Identifier$/.test(e.property.type)));

/** Makes a loop or callback count, so that `rows[i]` names the item it is at. */
export function count(
	loop: B.Node,
	listOf: (s: B.Node) => Site | null,
	kindOf: (e: B.Node) => string | null,
	names: Named,
): boolean {
	if (loop.type === 'ArrowFunctionExpression' || loop.type === 'FunctionExpression') {
		if (loop.params.length !== 1) return false;
		loop.params.push(id(names.fresh('index')));
		return true;
	}
	if (loop.type !== 'ForOfStatement') return false;
	const { left, right } = loop;
	const pattern = left.type === 'VariableDeclaration' ? left.declarations[0]?.id : null;
	if (!pattern) return false;
	let over: B.Node = right;
	let how = '';
	if (right.type === 'CallExpression' && right.callee.type === 'MemberExpression') {
		how = (right.callee.property as B.Identifier).name;
		over = right.callee.object;
	}
	if (how === 'values' && right.type === 'CallExpression' && right.arguments.length === 1) {
		// `for (const list of Object.values(by))`
		const callee = right.callee as B.MemberExpression;
		if (callee.object.type !== 'Identifier' || callee.object.name !== 'Object') return false;
		callee.property = id('entries');
		(left as B.VariableDeclaration).declarations[0] = variableDeclarator(
			arrayPattern([id(names.fresh('key')), pattern]),
		);
		return true;
	}
	const kind = kindOf(over);
	const site = listOf(loop);
	if (!isPath(over) || !site) return false;
	const body = loop.body.type === 'BlockStatement' ? loop.body.body : [loop.body];
	const take = (value: B.Expression): B.Statement =>
		variableDeclaration(variableDeclarator(pattern, value));
	if (kind === 'map' && how === 'values') {
		const key = names.fresh('key');
		loop.right = over as B.Expression;
		(left as B.VariableDeclaration).declarations[0] = variableDeclarator(
			arrayPattern([id(key), pattern as B.Identifier]),
		);
		return true;
	}
	if (kind !== 'array' || (how && how !== 'values')) return false;
	const i = names.fresh('index');
	const at = {
		...member(copyOf(over) as B.Expression, ''),
		computed: true,
		property: id(i),
	} as B.MemberExpression;
	const walk = forStatement(
		variable('let', i, numericLiteral(0)),
		binaryExpression('<', id(i), member(copyOf(over) as B.Expression, 'length')),
		increment(id(i)),
		block([take(at), ...body]),
	);
	walk.loc = loop.loc ?? null;
	return replace(site, [walk]);
}
