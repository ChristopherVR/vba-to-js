import type * as B from '@babel/types';
import { FRIEND_METADATA } from '../bridge/names';

/** Generated VBA visibility metadata, not a user field or arbitrary static initializer. */
export function isFriendMetadata(m: B.Node): m is B.ClassProperty & { value: B.ArrayExpression } {
	return (
		m.type === 'ClassProperty' &&
		m.static === true &&
		!m.computed &&
		m.key.type === 'StringLiteral' &&
		m.key.value === FRIEND_METADATA &&
		m.value?.type === 'ArrayExpression' &&
		m.value.elements.every((e) => e?.type === 'StringLiteral')
	);
}
