// `arguments`: a function that uses it takes all it is given as one list, `(...given)`, and its
// parameters are variables that it fills from that list.
import type * as B from '@babel/types';
import { expression } from './steps/code';
import type { Project } from './files';
import { lengthOf } from './function-details';
import { find, id, isFunction, rewrite, typed, variable, type Made } from './rewrite';
import { keyword, listOf } from './support-call';
import { patternNames } from './steps/bindings';

type Plain = B.FunctionDeclaration | B.FunctionExpression | B.ClassMethod | B.ObjectMethod;

const isPlain = (n: B.Node): n is Plain =>
	isFunction(n) && n.type !== 'ArrowFunctionExpression' && n.body.type === 'BlockStatement';

const isArguments = (n: B.Node): n is B.Identifier =>
	n.type === 'Identifier' && n.name === 'arguments';

export function argumentsObjects(project: Project): void {
	for (const { program } of project.files)
		for (const f of find(program, isPlain)) {
			const uses = find(f.body, isArguments, (n) => !isPlain(n));
			if (!uses.length || f.params.some((p) => p.type === 'TSParameterProperty')) continue;
			if (f.params.some((p) => patternNames(p).some((n) => n.name === 'arguments'))) continue;
			const given = project.names.fresh('given');
			(f as Made).takes = lengthOf(f.params);
			const taken = f.params.flatMap((p, i) => parameter(p, i, given));
			rewrite(f.body, (n) => {
				if (n !== f.body && isPlain(n)) return false;
				return isArguments(n) ? { ...id(given), loc: n.loc ?? null } : undefined;
			});
			f.body.body.unshift(...taken);
			f.params = [
				{
					type: 'RestElement',
					argument: id(given),
					typeAnnotation: typed(listOf(keyword('Any'))),
				} as unknown as B.RestElement,
			];
		}
}

/** What a parameter is given, as a variable. */
function parameter(p: B.Node, i: number, given: string): B.Statement[] {
	const [target, start] = p.type === 'AssignmentPattern' ? [p.left, p.right] : [p, null];
	const names = { given, i };
	if (target.type === 'RestElement') {
		const rest = variable('const', 'x', expression('$given.slice($i)', names));
		(rest.declarations[0] as B.VariableDeclarator).id = target.argument as B.Identifier;
		return [rest];
	}
	const { typeAnnotation, optional } = target as B.Identifier;
	// (A default is for what is not given, and for `undefined`.)
	const value = start
		? expression('$given.length > $i && $given[$i] !== undefined ? $given[$i] : $start', {
				...names,
				start,
			})
		: optional || !typeAnnotation
			? expression('$given.length > $i ? $given[$i] : undefined', names)
			: expression('$given[$i]', names);
	const made = variable('let', 'x', value);
	const name = { ...target, optional: null } as B.Identifier;
	if (optional && typeAnnotation?.type === 'TSTypeAnnotation')
		name.typeAnnotation = typed({
			type: 'TSUnionType',
			types: [typeAnnotation.typeAnnotation, { type: 'TSUndefinedKeyword' }],
		} as B.TSUnionType);
	(made.declarations[0] as B.VariableDeclarator).id = name;
	return [made];
}
