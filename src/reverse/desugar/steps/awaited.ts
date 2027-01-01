// A `for await` loop takes each item and waits for it on the first line of its body.
import type * as B from '@babel/types';
import { copyOf } from '../rewrite';
import { supportName } from '../support-call';

/** `for await`: `const x = <awaited item>;`, which starts the body, has the type of the item. */
export function awaitedType(item: B.Statement, body: B.Statement): void {
	const first = body.type === 'BlockStatement' ? body.body[0] : null;
	if (item.type !== 'VariableDeclaration' || first?.type !== 'VariableDeclaration') return;
	const [from, to] = [item.declarations[0]?.id, first.declarations[0]];
	if (from?.type !== 'Identifier' || to?.id.type !== 'Identifier' || to.id.typeAnnotation) return;
	const { init } = to;
	const waits =
		init && supportName(init) === 'PromiseAwait' ? (init as B.CallExpression).arguments[0] : null;
	if (waits?.type === 'Identifier' && waits.name === from.name && from.typeAnnotation)
		to.id.typeAnnotation = copyOf(from.typeAnnotation);
}
