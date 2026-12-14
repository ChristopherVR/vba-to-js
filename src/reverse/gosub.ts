import type * as B from '@babel/types';
import { vbaIdentifier } from '../bridge/names';
import type { StatementWriter } from './statements';

/** An On GoSub to local subroutines is a switch over the checked branch number.
 * Require the full shape so a user edit to a case or a break is never dropped. */
export function onGoSub(st: StatementWriter, s: B.SwitchStatement): boolean {
	const test = s.discriminant;
	if (
		test.type !== 'CallExpression' ||
		st.x.calls.helperName(test.callee) !== 'onBranch' ||
		test.arguments.length !== 1 ||
		!s.cases.length
	)
		return false;
	const selector = test.arguments[0];
	if (!selector || selector.type === 'ArgumentPlaceholder' || selector.type === 'SpreadElement')
		return false;
	const labels: string[] = [];
	for (const branch of s.cases) {
		if (branch.test?.type !== 'NumericLiteral' || branch.test.value !== labels.length + 1)
			return false;
		const block = branch.consequent[0];
		if (
			branch.consequent.length !== 1 ||
			block?.type !== 'BlockStatement' ||
			block.body.length !== 2
		)
			return false;
		const [call, stop] = block.body;
		if (stop?.type !== 'BreakStatement' || stop.label || call?.type !== 'ExpressionStatement')
			return false;
		const e = call.expression;
		if (
			e.type !== 'CallExpression' ||
			e.arguments.length !== 0 ||
			e.callee.type !== 'Identifier' ||
			!st.proc.subroutines.has(e.callee.name)
		)
			return false;
		labels.push(vbaIdentifier(e.callee.name));
	}
	st.line(s, `On ${st.x.text(selector)} GoSub ${labels.join(', ')}`);
	return true;
}
