// Each internal state is a real branch, loop edge or join. Recover the
// enclosing VBA constructs from those edges and their current expressions.
import type * as B from '@babel/types';
import type { StatementWriter } from './statements';

type Block = 'If' | 'Select' | 'While' | 'Do' | 'For' | 'Each' | 'With';

function jump(body: readonly B.Statement[], state: string): boolean {
	const [a, b] = body;
	return (
		body.length === 2 &&
		a?.type === 'ExpressionStatement' &&
		a.expression.type === 'AssignmentExpression' &&
		a.expression.operator === '=' &&
		a.expression.left.type === 'Identifier' &&
		a.expression.left.name === state &&
		a.expression.right.type === 'StringLiteral' &&
		a.expression.right.value.startsWith('@') &&
		b?.type === 'ContinueStatement' &&
		b.label?.name === 'machine'
	);
}

export class MachineBlocks {
	private readonly stack: { kind: Block; value: string; line: number; slot?: number }[] = [];
	/** The first line of the block closed last. */
	private closed = -1;
	private collection: { slot: number; source: string } | undefined;
	constructor(
		private readonly st: StatementWriter,
		private readonly state: string,
		private readonly flow: string | undefined,
	) {}

	private method(node: B.Node | null | undefined, name: string) {
		const call = node?.type === 'ExpressionStatement' ? node.expression : node;
		if (call?.type !== 'CallExpression') return;
		const { callee, arguments: args } = call;
		if (
			callee.type !== 'MemberExpression' ||
			callee.computed ||
			callee.object.type !== 'Identifier' ||
			callee.object.name !== this.flow ||
			callee.property.type !== 'Identifier' ||
			callee.property.name !== name ||
			args[0]?.type !== 'NumericLiteral'
		)
			return;
		return { slot: args[0].value, args: args.slice(1) };
	}

	/** The collection of a For Each: `withSubject(id, flow.vacant(slot, items), true)` holds `items`. */
	private walked(source: B.Node, copy: boolean): string {
		const { x, ctx } = this.st;
		const held = source.type === 'CallExpression' ? source.arguments[1] : undefined;
		const items = (this.method(held, 'vacant')?.args[0] ?? source) as B.Expression;
		const text = x.text(items);
		// The loop copies what `Me.A` returns, but walks the variable `A` itself.
		if (!copy || items.type !== 'MemberExpression' || items.object.type !== 'ThisExpression')
			return text;
		return ctx.info.cls?.members.get(text.toLowerCase())?.kind === 'field' ? `Me.${text}` : text;
	}

	private start(kind: Block, header: string, value = '') {
		this.st.emit(header);
		const line = this.st.w.last;
		this.st.w.indent();
		this.stack.push({ kind, value, line });
		return true;
	}

	private close(header: string) {
		this.closed = this.stack.pop()?.line ?? -1;
		this.st.w.dedent();
		this.st.emit(header);
		return true;
	}

	private middle(header: string) {
		this.st.w.dedent();
		this.st.emit(header);
		this.st.w.indent();
		return true;
	}

	finish(node: B.Node) {
		if (!this.stack.length) return;
		this.st.ctx.unsupported(node, 'Unclosed VBA control states in the switch loop');
		for (const _ of this.stack) this.st.w.dedent();
	}

	write(node: B.StringLiteral, body: readonly B.Statement[]): boolean {
		const role = /^@([a-zA-Z]+)\d+$/.exec(node.value)?.[1];
		if (!role || role === 'return') return false;
		const top = this.stack.at(-1);
		const first = body[0];
		const empty = !body.length;
		const x = this.st.x;
		const bad = () => {
			this.st.ctx.unsupported(node, 'Unrecognized branch or loop in the VBA state machine');
			return true;
		};
		this.st.lead(node);
		const branch =
			body.length === 1 &&
			first?.type === 'IfStatement' &&
			!first.alternate &&
			first.consequent.type === 'BlockStatement' &&
			jump(first.consequent.body, this.state)
				? first.test
				: null;
		const test =
			branch?.type === 'UnaryExpression' && branch.operator === '!' ? branch.argument : null;
		const edge = jump(body, this.state);
		switch (role) {
			case 'with':
			case 'withRecord': {
				if (
					body.length !== 1 ||
					first?.type !== 'ExpressionStatement' ||
					first.expression.type !== 'AssignmentExpression' ||
					first.expression.operator !== '=' ||
					first.expression.left.type !== 'Identifier'
				)
					return bad();
				const name = first.expression.left.name;
				const source = first.expression.right;
				this.start('With', 'With ' + x.text(source), name);
				const subject = role === 'withRecord' ? name + '.value' : name;
				const type = role === 'withRecord' ? x.placeOf(source) : x.kindOf(source);
				if (type) this.st.proc.subjects.set(subject, type);
				else this.st.proc.subjects.delete(subject);
				this.st.proc.withs.push(subject);
				return true;
			}
			case 'endWith':
				if (
					top?.kind !== 'With' ||
					body.length !== 1 ||
					first?.type !== 'ExpressionStatement' ||
					first.expression.type !== 'AssignmentExpression' ||
					first.expression.operator !== '=' ||
					first.expression.left.type !== 'Identifier' ||
					first.expression.left.name !== top.value ||
					first.expression.right.type !== 'Identifier' ||
					!(
						first.expression.right.name === 'undefined' ||
						this.st.ctx.helpers.get(first.expression.right.name) === 'Nothing'
					)
				)
					return bad();
				this.st.proc.withs.pop();
				return this.close('End With');
			case 'each': {
				const close = this.method(first, 'closeEach');
				const open = this.method(body[1], 'openEach');
				if (body.length !== 2 || !open || open.args.length < 1 || close?.slot !== open.slot)
					return bad();
				this.collection = {
					slot: open.slot,
					source: this.walked(open.args[0]!, close?.args[0]?.type === 'StringLiteral'),
				};
				return true;
			}
			case 'fetch': {
				const fetch = this.method(test, 'fetch');
				if (!fetch || fetch.args.length < 1 || fetch.slot !== this.collection?.slot) return bad();
				const element = x.text(fetch.args[0]!);
				this.start('Each', 'For Each ' + element + ' In ' + this.collection.source, element);
				this.stack.at(-1)!.slot = fetch.slot;
				this.collection = undefined;
				return true;
			}
			case 'nextEach':
			case 'nextEachNamed':
				if (this.method(branch, 'fetch')?.slot !== top?.slot || top?.kind !== 'Each') return bad();
				this.st.w.dedent();
				this.st.emit(role === 'nextEachNamed' ? 'Next ' + top.value : 'Next');
				return true;
			case 'endEach': {
				const close = this.method(first, 'closeEach');
				if (
					top?.kind !== 'Each' ||
					body.length !== 1 ||
					!close ||
					close.slot !== top.slot ||
					close.args.length
				)
					return bad();
				this.closed = this.stack.pop()?.line ?? -1;
				return true;
			}
			case 'if':
				return test ? this.start('If', 'If ' + x.text(test) + ' Then') : bad();
			case 'elseIf':
				return test && top?.kind === 'If' ? this.middle('ElseIf ' + x.text(test) + ' Then') : bad();
			case 'else':
				return empty && top?.kind === 'If' ? this.middle('Else') : bad();
			case 'endIf':
				return empty && top?.kind === 'If' ? this.close('End If') : bad();
			case 'select': {
				if (
					body.length !== 1 ||
					first?.type !== 'ExpressionStatement' ||
					first.expression.type !== 'AssignmentExpression' ||
					first.expression.operator !== '='
				)
					return bad();
				const { left, right } = first.expression;
				if (left.type !== 'MemberExpression' || !left.computed) return bad();
				return this.start('Select', 'Select Case ' + x.text(right), x.text(left));
			}
			case 'case':
			case 'caseElse': {
				if (top?.kind !== 'Select') return bad();
				const tests = test && this.st.select.tests(test, top.value);
				if (role === 'case' ? !tests : !empty) return bad();
				this.st.emit('Case ' + (tests ? tests.join(', ') : 'Else'));
				this.st.w.indent();
				return true;
			}
			case 'endSelect':
				if (!empty || top?.kind !== 'Select') return bad();
				this.st.w.dedent();
				return this.close('End Select');
			case 'join':
				if (!edge || (top?.kind !== 'If' && top?.kind !== 'Select')) return bad();
				if (top.kind === 'Select') this.st.w.dedent();
				return true;
			case 'do':
				return empty ? this.start('Do', 'Do') : bad();
			case 'doWhile':
				return test ? this.start('Do', 'Do While ' + x.text(test)) : bad();
			case 'doUntil':
				return branch ? this.start('Do', 'Do Until ' + x.text(branch)) : bad();
			case 'while':
				return test ? this.start('While', 'While ' + x.text(test)) : bad();
			case 'wend':
				return edge && top?.kind === 'While' ? this.close('Wend') : bad();
			case 'loop':
				return edge && top?.kind === 'Do' ? this.close('Loop') : bad();
			case 'loopWhile':
				return branch && top?.kind === 'Do' ? this.close('Loop While ' + x.text(branch)) : bad();
			case 'loopUntil':
				return test && top?.kind === 'Do' ? this.close('Loop Until ' + x.text(test)) : bad();
			case 'for': {
				if (
					test?.type !== 'CallExpression' ||
					test.callee.type !== 'MemberExpression' ||
					test.callee.property.type !== 'Identifier' ||
					test.callee.property.name !== 'begin'
				)
					return bad();
				const [slot, place, type, start, end, delta] = test.arguments;
				if (
					slot?.type !== 'NumericLiteral' ||
					!place ||
					type?.type !== 'StringLiteral' ||
					!start ||
					!end ||
					test.arguments.length > 6
				)
					return bad();
				const counter = x.text(place);
				return this.start(
					'For',
					'For ' +
						counter +
						' = ' +
						x.text(start) +
						' To ' +
						x.text(end) +
						(delta ? ' Step ' + x.text(delta) : ''),
					counter,
				);
			}
			case 'next':
			case 'nextNamed':
				return top?.kind === 'For' &&
					branch?.type === 'CallExpression' &&
					branch.callee.type === 'MemberExpression' &&
					branch.callee.property.type === 'Identifier' &&
					branch.callee.property.name === 'advance'
					? this.close(role === 'nextNamed' ? 'Next ' + top.value : 'Next')
					: bad();
			case 'exitDo':
			case 'exitFor':
				if (!edge) return bad();
				this.st.emit(role === 'exitDo' ? 'Exit Do' : 'Exit For');
				return true;
			case 'past':
				// Resume Next is past the loop only when it is on one line.
				if (empty && this.closed >= 0) this.st.w.fold(this.closed);
				return empty || bad();
			case 'endFor':
			case 'endDo':
			case 'endWhile':
			case 'body':
				return empty || bad();
			default:
				return false;
		}
	}
}
