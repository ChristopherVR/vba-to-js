// A generator (`function* f()`) that ends, and whose caller cannot tell when its values were made, is
// a function that returns them in an array. Any other one is an object that steps from one `yield`
// to the next (`steps/`), as VBA cannot suspend a procedure.
import type * as B from '@babel/types';
import type { HandFile, Project } from './files';
import { call, giveBack, id, isFunction, member, rewrite, run, typed, variable } from './rewrite';
import { isYield, type GeneratorNode } from './steps/model';
import { iterates } from './steps/symbols';
import { writeSteps } from './steps';

export function generators(project: Project): void {
	if (project.files.some((f) => iterates(f.program)))
		writeSteps(project, (file, f) => collect(project, file, f));
}

function collect(project: Project, file: HandFile, f: GeneratorNode): void {
	project.note(
		file,
		f,
		'A generator is a function that returns all its values in an array: it runs to its end before the first one is used',
	);
	const list = project.names.fresh('yielded');
	const item = itemType(f);
	rewrite(f.body, (n) => {
		if (isFunction(n)) return false;
		if (n.type === 'ReturnStatement') return { ...n, argument: id(list) } as B.ReturnStatement;
		if (n.type !== 'ExpressionStatement' || !isYield(n.expression)) return;
		const { delegate, argument } = n.expression;
		if (!delegate) return add(list, argument ?? id('undefined'), n);
		const each = project.names.fresh('item');
		return {
			type: 'ForOfStatement',
			left: variable('const', each, null),
			right: argument as B.Expression,
			body: add(list, id(each), n),
			await: false,
			loc: n.loc,
		} as unknown as B.ForOfStatement;
	});
	const { body } = f.body;
	body.unshift(
		variable(
			'const',
			list,
			{ type: 'ArrayExpression', elements: [] } as unknown as B.Expression,
			item,
		),
	);
	if (body.at(-1)?.type !== 'ReturnStatement') body.push(giveBack(id(list)));
	f.generator = false;
	f.returnType = typed(item);
}

const add = (list: string, value: B.Expression, at: B.Node): B.ExpressionStatement =>
	Object.assign(run(call(member(id(list), 'push'), [value])), { loc: at.loc });

/** `Generator<number>` as `number[]`. */
function itemType(f: GeneratorNode): B.TSType {
	const t = f.returnType?.type === 'TSTypeAnnotation' ? f.returnType.typeAnnotation : null;
	const item = t?.type === 'TSTypeReference' ? t.typeParameters?.params[0] : undefined;
	return {
		type: 'TSArrayType',
		elementType: item ?? { type: 'TSAnyKeyword' },
	} as B.TSArrayType;
}
