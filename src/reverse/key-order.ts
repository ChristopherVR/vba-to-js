// Whether the objects of a program may have whole numbers as keys (`byLength[word.length] = ...`),
// which TypeScript lists before the others, in order (support-order.ts).
import type * as B from '@babel/types';
import { find } from './desugar/rewrite';
import type { StaticTypes } from './static-types';
import type { VbaType } from './types';

const isWhole = (key: string): boolean => /^(?:0|[1-9]\d{0,9})$/.test(key);

/** Whether a key may be a whole number: one that is not written out may be. */
function mayBeWhole(key: B.Node, statics: StaticTypes): boolean {
	const e = statics.constantValue(key) ?? key;
	if (e.type === 'StringLiteral') return isWhole(e.value);
	if (e.type === 'NumericLiteral') return isWhole(String(e.value));
	if (e.type === 'TemplateLiteral') return !e.quasis.some((q) => /[^\d]/.test(q.value.raw));
	return !statics.of(key)?.symbol;
}

const isCallOf = (n: B.Node, object: string, name: string): boolean =>
	n.type === 'CallExpression' &&
	n.callee.type === 'MemberExpression' &&
	!n.callee.computed &&
	n.callee.object.type === 'Identifier' &&
	n.callee.object.name === object &&
	n.callee.property.type === 'Identifier' &&
	n.callee.property.name === name;

export function hasWholeKeys(programs: readonly B.Node[], statics: StaticTypes): boolean {
	const isStore = (target: B.Node): boolean => {
		if (target.type !== 'MemberExpression' || !target.computed) return false;
		const held = statics.of(target.object);
		const key = statics.of(target.property);
		// (`m[k] = m[k] || []` where nothing tells what either is)
		const isRecord = held ? held.dict === 'record' : !key || key.name === 'String';
		return isRecord && mayBeWhole(target.property, statics);
	};
	const gives = (n: B.Node): boolean => {
		if (n.type === 'AssignmentExpression') return isStore(n.left);
		if (n.type === 'ObjectExpression')
			return n.properties.some(
				(p) =>
					p.type === 'ObjectProperty' &&
					(p.computed || p.key.type !== 'Identifier') &&
					mayBeWhole(p.key, statics),
			);
		return isCallOf(n, 'Object', 'fromEntries') || isCallOf(n, 'JSON', 'parse');
	};
	return programs.some((p) => find(p, (n): n is B.Node => gives(n)).length > 0);
}

/** Whether an object of a type may have such keys: not one whose fields are all named. */
export function isOpenRecord(t: VbaType | null): boolean {
	const shape = t?.shape;
	return !shape || !!shape.item || !shape.names.length || shape.names.some(isWhole);
}
