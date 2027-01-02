// `f.length` and `f.name` of a function that is called where they are asked: how many arguments `curry`
// waits for, what a log calls it. The functions of the program get both noted, for the class that
// stands for them (lambda-site.ts).
import type * as B from '@babel/types';
import type { Project } from './files';
import { find, id, isFunction, keyName, rewrite, type Made } from './rewrite';
import { Bindings, type Binding } from './steps/bindings';
import { keyword, support } from './support-call';

const DETAILS: Readonly<Record<string, readonly ['FunctionLength' | 'FunctionName', B.TSType]>> = {
	length: ['FunctionLength', keyword('Number')],
	name: ['FunctionName', keyword('String')],
};

export function functionDetails(project: Project): void {
	let isAsked = false;
	const called = calledMembers(project);
	const isCalledAs = (name: string): boolean => called.has(name) || FUNCTION.test(name);
	for (const { program, untyped } of project.files) {
		let bindings: Bindings | null = null;
		rewrite(program, (n, parent, key) => {
			if (n.type !== 'MemberExpression' || n.computed) return;
			const name = keyName({ key: n.property } as B.Node) ?? '';
			// (`layer.fn.length` where the program has `layer.fn(...)`.)
			if (untyped && name === 'length' && n.object.type === 'MemberExpression') {
				if (n.object.computed || !isCalledAs(nameIn(n.object))) return;
				if (isChanged(parent, key)) return;
				isAsked = true;
				return support('LengthOfAny', [n.object], keyword('Number'));
			}
			if (n.object.type !== 'Identifier') return;
			const detail = Object.hasOwn(DETAILS, name) ? DETAILS[name] : undefined;
			if (!detail || (key === 'left' && parent?.type === 'AssignmentExpression')) return;
			bindings ??= new Bindings(program);
			const b = bindings.of(n.object);
			if (!b || !isCalled(b)) return;
			isAsked = true;
			return support(detail[0], [id(n.object.name)], detail[1]);
		});
	}
	if (isAsked) for (const { program } of project.files) tell(program);
}

/** What members that hold functions are called. */
const FUNCTION = /^(?:fn|func|cb|callback|handler|listener|middleware)$/;

const isChanged = (parent: B.Node | null, key: string): boolean =>
	parent?.type === 'UpdateExpression' ||
	(key === 'left' && parent?.type === 'AssignmentExpression');

const nameIn = (n: B.MemberExpression): string => keyName({ key: n.property } as B.Node) ?? '';

/** The names of members that the program calls. */
function calledMembers(project: Project): ReadonlySet<string> {
	const calls = project.files.flatMap(({ program }) =>
		find(program, (n): n is B.CallExpression => n.type === 'CallExpression'),
	);
	return new Set(
		calls.flatMap(({ callee }) =>
			callee.type === 'MemberExpression' && !callee.computed ? [nameIn(callee)] : [],
		),
	);
}

/** The `length` of a function: how many parameters stand before one with a default. */
export function lengthOf(params: readonly B.Node[]): number {
	const end = params.findIndex((p) => p.type === 'AssignmentPattern' || p.type === 'RestElement');
	return end < 0 ? params.length : end;
}

/** Whether a variable holds a function, as the program calls it. */
function isCalled(b: Binding): boolean {
	if (b.kind === 'function') return true;
	const { node } = b;
	if (node.type === 'VariableDeclarator' && node.init && isFunction(node.init)) return true;
	return b.uses.some(({ id: use, parent }) => {
		if (parent.type === 'CallExpression') return parent.callee === use;
		if (parent.type !== 'MemberExpression' || parent.object !== use) return false;
		return /^(?:apply|call)$/.test(keyName({ key: parent.property } as B.Node) ?? '');
	});
}

/** Notes what every function of a file says of itself. */
function tell(program: B.Node): void {
	const names = new Map<B.Node, string>();
	const call = (f: B.Node | null | undefined, by: B.Node | null | undefined): void => {
		const name = by?.type === 'Identifier' ? by.name : null;
		if (f && name && isFunction(f) && !names.has(f)) names.set(f, name);
	};
	for (const n of find(program, (_): _ is B.Node => true)) {
		if (n.type === 'VariableDeclarator') call(n.init, n.id);
		else if (n.type === 'AssignmentExpression') call(n.right, n.left);
		else if (n.type === 'AssignmentPattern') call(n.right, n.left);
		else if (n.type === 'ObjectProperty' || n.type === 'ClassProperty') {
			const key = keyName(n);
			if (key !== null) call(n.value, id(key));
		}
	}
	for (const f of find(program, isFunction)) {
		const params = 'params' in f ? (f.params as readonly B.Node[]) : [];
		const own =
			'id' in f && f.id?.type === 'Identifier' ? f.id.name : 'key' in f ? keyName(f) : null;
		(f as Made).told = {
			name: own ?? names.get(f) ?? '',
			length: (f as Made).takes ?? lengthOf(params),
		};
	}
}
