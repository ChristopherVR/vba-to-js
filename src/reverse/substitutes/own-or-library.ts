// `env.find(name)`, `stack.push(x)` where nothing tells what the object is and a class of the program
// has a method of that name: an array has one too. Which of them is meant is asked when the program
// runs: an object has its own, and what is no object is an array or a text.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, type Out } from '../syntax';
import { plain } from '../array-changes';
import { nameOf } from '../desugar/name-index';
import { find, isFunction } from '../desugar/rewrite';
import { CALLBACK_METHODS, isValued } from './inline-callbacks';
import { CALLABLE, VARIANT } from '../types';

/** What arrays and texts have. */
const LIBRARY = new Set(
	[Array, String].flatMap((c) =>
		Object.getOwnPropertyNames(c.prototype).filter(
			(n) => !/^(?:constructor|length|toString)$/.test(n),
		),
	),
);

/** Whether reading an expression again does nothing else. */
const isQuiet = (e: B.Node): boolean =>
	!find(e, (n): n is B.Node =>
		/^(?:Optional)?CallExpression$|^(?:New|Assignment|Update|Await|Yield)Expression$/.test(n.type),
	).length;

/** `lists.get(key)`: the changed list goes back into the Map. */
const isGet = (e: B.Node): boolean =>
	e.type === 'CallExpression' &&
	e.callee.type === 'MemberExpression' &&
	nameOf(e.callee.property, e.callee.computed) === 'get';

/** At most this many arguments go through `CallMember`. */
const ARGUMENTS = 6;

/** `utils.map(list, (x) => ...)`: what comes after the function of an array's method is none. */
const isHelper = ({ callee: c, arguments: [list, f] }: B.CallExpression): boolean =>
	c.type === 'MemberExpression' &&
	c.property.type === 'Identifier' &&
	CALLBACK_METHODS.has(c.property.name) &&
	!!list &&
	!isFunction(list) &&
	!!f &&
	isFunction(f);

export class OwnOrLibrary {
	/** The calls whose array form is being written. */
	private readonly parted = new WeakSet<B.Node>();

	constructor(private readonly x: ExpressionWriter) {}

	/** Whether the object of a call may be one of a class that has the method itself. */
	isOpen(e: B.Node): e is B.CallExpression & { callee: B.MemberExpression } {
		if (e.type !== 'CallExpression' || !this.x.ctx.handwritten || this.parted.has(e)) return false;
		const { callee: c, arguments: args } = e;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return false;
		const { name } = c.property;
		if (!LIBRARY.has(name) || args.length > ARGUMENTS) return false;
		if (args.some((a) => a.type === 'SpreadElement') || c.object.type === 'Super') return false;
		// (A function that is written in place of the call is for an array.)
		if (args.some((a) => isFunction(a)) && !isValued(e) && !isHelper(e)) return false;
		return this.x.ctx.program.keys.hasMethod(name) && this.x.types.isUnknown(c.object);
	}

	/** The call, written ahead of the statement: its value, or null for one that is not open. */
	call(e: B.CallExpression, wanted: boolean): Out | null {
		if (!this.isOpen(e)) return null;
		const { x } = this;
		const { support } = x.ctx.generated;
		const { name } = e.callee.property as B.Identifier;
		const result = wanted ? x.temp('result', VARIANT) : null;
		x.before(() => {
			const { st } = x;
			const place = this.placeOf(e.callee.object);
			const [object, ...args] = [place, ...(e.arguments as B.Expression[])].map((a) =>
				this.held(a),
			) as [B.Expression, ...B.Expression[]];
			const text = x.text(object);
			const given = x.calls.args(args, undefined, true);
			const list = `${text}, "${name}"${given ? `, ${given}` : ''}`;
			support.named.call(name, args.length);
			const own = support.call('CallMember');
			// (`find('a')` with a text is none of an array.)
			const t = args[0] && CALLBACK_METHODS.has(name) ? x.kindOf(args[0]) : null;
			if (isHelper(e) || (t && !t.callable && !t.object && t.name !== 'Variant')) {
				st.emit(result ? `${support.call('LetAny')} ${result}, ${own}(${list})` : `${own} ${list}`);
				return;
			}
			st.emit(`If IsObject(${text}) Then`);
			st.nested(() =>
				st.emit(result ? `${support.call('LetAny')} ${result}, ${own}(${list})` : `${own} ${list}`),
			);
			st.w.line('Else');
			st.nested(() => {
				// (An array that changes is changed where it is.)
				const callee = { ...e.callee, object: place } as B.MemberExpression;
				const other = { ...e, callee, arguments: args } as B.CallExpression;
				this.parted.add(other);
				if (!result) {
					for (const line of x.sub.expressionStatement(other, other)) st.emit(line);
					return st.flush();
				}
				const value = x.text(other);
				st.emit(`${support.call('LetAny')} ${result}, ${value}`);
				return st.flush();
			});
			st.w.line('End If');
		});
		return atom(result ?? '');
	}

	/**
	 * Where the object of the call is, to be read there and stored back: what it takes to get there
	 * is worked out once (`this.next().list` is the list of one object).
	 */
	private placeOf(e: B.Expression): B.Expression {
		const at = plain(e) as B.Expression;
		if (at.type === 'Identifier' || at.type === 'ThisExpression' || at.type === 'Super') return at;
		if (at.type === 'MemberExpression' || isGet(at))
			return this.x.sub.collections.json.settled(at) as B.Expression;
		// `(this.list ||= []).push(x)`: the assignment, then the change where it stored.
		if (at.type === 'AssignmentExpression' && at.left.type !== 'ObjectPattern') {
			const left = this.placeOf(at.left as B.Expression);
			const store = left === at.left ? at : ({ ...at, left } as B.AssignmentExpression);
			for (const line of this.x.sub.expressionStatement(store, store)) this.x.st.emit(line);
			return left;
		}
		return this.held(at);
	}

	/** A value that is read twice: a variable, unless it is one. */
	private held(e: B.Expression): B.Expression {
		const { x } = this;
		if (/Literal$/.test(e.type)) return e;
		const text = x.text(e);
		if (x.isVariable(e, text))
			// (What a call gave is in a variable by now, and the call is not made again.)
			return isQuiet(e) ? e : x.alias(text, x.kindOf(e));
		const isFunction = /^(?:Arrow)?Function(?:Expression)?$/.test(e.type);
		const type = isFunction ? CALLABLE : VARIANT;
		const t = x.temp('held', type);
		x.st.emit(
			isFunction ? `Set ${t} = ${text}` : `${x.ctx.generated.support.call('LetAny')} ${t}, ${text}`,
		);
		return x.alias(t, type);
	}
}
