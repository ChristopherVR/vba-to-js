// `const n = Number(text); if (isNaN(n))`: VBA has no NaN to hold, so in a function that asks, the
// variable gets Null for text that is not a number (NumberOrNull, LeadingNumber). Null goes through
// calculations and fails every comparison, as NaN does. `isNaN(Number(text))` asks the same directly.
import type * as B from '@babel/types';
import type { Project } from './files';
import { fileNamesOf } from './globals';
import { find, isFunction, rewrite } from './rewrite';
import { support } from './support-call';

const READS = new Set(['Number', 'parseInt', 'parseFloat']);

export function notNumbers(project: Project): void {
	for (const file of project.files) {
		const names = fileNamesOf(file);
		if (names.has('isNaN') || [...READS].some((name) => names.has(name))) continue;
		for (const f of find(file.program, isFunction)) {
			const asked = askedIn(f);
			if (!asked.size) continue;
			rewrite(f, (n) => {
				if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && asked.has(n.id.name)) {
					const made = orNull(n.init);
					if (made) {
						n.init = made;
						n.id.typeAnnotation = null;
					}
				} else if (n.type === 'AssignmentExpression' && n.operator === '=') {
					const made = n.left.type === 'Identifier' && asked.has(n.left.name) && orNull(n.right);
					if (made) n.right = made;
				}
			});
		}
		rewrite(file.program, (n) => {
			if (!isAsking(n)) return;
			const made = orNull(n.arguments[0]);
			if (made) n.arguments[0] = made;
		});
	}
}

/** The variables a function asks `isNaN` of. */
function askedIn(f: B.Function): Set<string> {
	const out = new Set<string>();
	for (const n of find(f, isAsking)) {
		const [of] = n.arguments;
		if (of?.type === 'Identifier') out.add(of.name);
	}
	return out;
}

/** `isNaN(x)`, `Number.isNaN(x)` and the same with isFinite. */
function isAsking(n: B.Node): n is B.CallExpression {
	if (n.type !== 'CallExpression') return false;
	const c = n.callee;
	if (c.type === 'Identifier') return c.name === 'isNaN' || c.name === 'isFinite';
	return (
		c.type === 'MemberExpression' &&
		!c.computed &&
		c.object.type === 'Identifier' &&
		c.object.name === 'Number' &&
		c.property.type === 'Identifier' &&
		(c.property.name === 'isNaN' || c.property.name === 'isFinite')
	);
}

/** `Number(x)`, `+x`, `parseInt(x)` or `parseFloat(x)` with Null for NaN, or null for another value. */
function orNull(e: B.Node | null | undefined): B.CallExpression | null {
	if (e?.type === 'UnaryExpression' && e.operator === '+') return support('NumberOrNull', [e.argument]);
	if (e?.type !== 'CallExpression') return null;
	const c = e.callee;
	const name =
		c.type === 'Identifier'
			? c.name
			: c.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === 'Number'
				? c.property.type === 'Identifier' && !c.computed && c.property.name
				: '';
	const [value, radix] = e.arguments;
	if (c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier') {
		// The moment of an invalid Date.
		if (c.property.name === 'getTime') return support('DateMs', [c.object]);
		if (c.object.type === 'Identifier' && c.object.name === 'Date' && c.property.name === 'parse')
			return value ? support('DateMs', [support('ParseDate', [value])]) : null;
	}
	if (!name || !READS.has(name) || !value) return null;
	if (name === 'Number') return support('NumberOrNull', [value]);
	if (radix && !(radix.type === 'NumericLiteral' && radix.value === 10)) return null;
	return support('LeadingNumber', [
		value,
		{ type: 'BooleanLiteral', value: name === 'parseInt' } as B.BooleanLiteral,
	]);
}
