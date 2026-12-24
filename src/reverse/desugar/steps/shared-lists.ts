// An array given to a generator that both sides go on with: TypeScript shares it, VBA would copy
// it into the object that steps. The caller's variable and the parameter are then one object that
// holds the array. Where that cannot be written it is refused, as the copy would go wrong silently.
import type * as B from '@babel/types';
import { spanOf } from '../../source';
import type { HandFile } from '../files';
import { find, id, member, rewrite, typed } from '../rewrite';
import type { Binding } from './bindings';
import { holderClass, hold, listChanges, mayBeList } from './captures';
import { expression } from './code';
import type { GeneratorNode, Model, Source } from './model';
import { typeRef } from './types';

interface Call {
	readonly file: HandFile;
	readonly node: B.CallExpression;
}

/** Shares the arrays of one generator's parameters. */
export function shareLists(model: Model, s: Source): void {
	const f = s.node as GeneratorNode;
	for (let i = 0; i < f.params.length; i++) {
		const p = f.params[i] as B.Node;
		if (p.type !== 'Identifier') continue;
		const b = model.scope(s.file).of(p);
		if (!b || !mayBeList(model.types.variable(s.file, b))) continue;
		const inside = listChanges(model, s.file, b).length > 0;
		const calls = callsOf(model, s);
		const given = calls.map((c) => ({
			...c,
			arg: c.node.arguments[i] as B.Expression | undefined,
		}));
		const outside = given.some((c) => c.arg && changesLater(model, c.file, c.node, c.arg));
		// An array nobody else has can be the generator's own.
		if (!outside && !(inside && given.some((c) => c.arg && !isFresh(c.arg)))) continue;
		share(model, s, b, i);
	}
}

const isFresh = (e: B.Node): boolean =>
	/^(?:Array|New|Call|OptionalCall)Expression$|Literal$/.test(e.type);

/** Whether the caller changes the array it gives after the call, or in the loop over the values. */
function changesLater(
	model: Model,
	file: HandFile,
	call: B.CallExpression,
	arg: B.Expression,
): boolean {
	const loopAround = find(
		file.program,
		(n): n is B.Loop =>
			/^(?:For|ForOf|ForIn|While|DoWhile)Statement$/.test(n.type) &&
			find(n, (x): x is B.CallExpression => x === call).length > 0,
	);
	const after = (n: B.Node): boolean =>
		(n.loc?.start.index ?? 0) > (call.loc?.start.index ?? 0) ||
		loopAround.some((l) => find(l, (x): x is B.Node => x === n).length > 0);
	if (arg.type === 'Identifier') {
		const b = model.scope(file).of(arg);
		return !!b && listChanges(model, file, b).some(after);
	}
	if (arg.type !== 'MemberExpression' || arg.property.type !== 'Identifier') return false;
	// `rows.items`: a change of `.items` in the loop over what the generator gives.
	const { name } = arg.property;
	return loopAround.some(
		(l) =>
			find(
				l.body,
				(n): n is B.CallExpression =>
					n.type === 'CallExpression' &&
					n.callee.type === 'MemberExpression' &&
					n.callee.object.type === 'MemberExpression' &&
					n.callee.object.property.type === 'Identifier' &&
					n.callee.object.property.name === name &&
					n.callee.property.type === 'Identifier' &&
					/^(?:push|pop|shift|unshift|splice|sort|reverse)$/.test(n.callee.property.name),
			).length > 0,
	);
}

function callsOf(model: Model, s: Source): Call[] {
	const f = s.node as GeneratorNode;
	const out: Call[] = [];
	for (const file of model.project.files)
		for (const node of find(
			file.program,
			(n): n is B.CallExpression => n.type === 'CallExpression',
		)) {
			const { callee } = node;
			if (callee.type === 'Identifier') {
				const b = model.scope(file).of(callee);
				const at = b && model.declaration(file, b)?.binding.node;
				if (at === f || (at?.type === 'VariableDeclarator' && at.init === f))
					out.push({ file, node });
			} else if (
				callee.type === 'MemberExpression' &&
				callee.property.type === 'Identifier' &&
				s.owner &&
				(f as B.ClassMethod).key?.type === 'Identifier' &&
				((f as B.ClassMethod).key as B.Identifier).name === callee.property.name
			)
				out.push({ file, node });
		}
	return out;
}

function share(model: Model, s: Source, b: Binding, i: number): void {
	const f = s.node as GeneratorNode;
	const calls = callsOf(model, s);
	const refuse = (at: B.Node, file: HandFile): void =>
		file.bag.error(
			'subset',
			`An array that a generator and its caller both go on using, and one of them changes, has no VBA form here (VBA copies arrays): keep it in a local variable of the caller, or in an object that both have`,
			spanOf(at),
		);
	const givens = calls.map((c) => ({ ...c, arg: c.node.arguments[i] as B.Expression | undefined }));
	const bad = givens.find((c) => {
		if (!c.arg || isFresh(c.arg)) return !c.arg;
		if (c.arg.type !== 'Identifier') return true;
		const own = model.scope(c.file).of(c.arg);
		return !own?.fn || own.header || own.kind === 'function';
	});
	if (bad || !givens.length) {
		refuse(bad?.node ?? f, bad?.file ?? s.file);
		return;
	}
	const { cls } = holderClass(model, s.file, 'any[]');
	for (const { file, node, arg } of givens) {
		if (arg?.type !== 'Identifier') {
			node.arguments[i] = expression('new $cls($arg)', { cls, arg: arg as B.Expression });
			continue;
		}
		const own = model.scope(file).of(arg);
		// Another call has given the variable its object.
		const name = own && hold(model, file, own);
		if (!name) {
			refuse(node, file);
			return;
		}
		// The call takes the object, not the array in it (`hold` has written `xsHeld.value`).
		node.arguments[i] = id(name);
	}
	const uses = new Set<B.Node>(
		(model.scope(s.file).of(f.params[i] as B.Node) ?? b).uses.map((u) => u.id),
	);
	const { name } = b;
	rewrite(f.body, (n) => {
		if (n.type === 'ObjectProperty' && n.shorthand && uses.has(n.value)) n.shorthand = false;
		return uses.has(n) ? member(id(name), 'value') : undefined;
	});
	model.held.add(name);
	(f.params[i] as B.Identifier).typeAnnotation = typed(typeRef(cls));
	model.changed();
}
