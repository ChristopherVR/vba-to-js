// `try`, `catch`, `finally` and `throw` with VBA's error handling (the translator's own `try`
// shapes are errors.ts's). A `try` arms a handler with `On Error GoTo`; the handler copies `Err`
// into the catch variable and leaves error mode with `Resume`, so the `catch` body runs with the
// enclosing handler back in place:
//
//       On Error GoTo Catch1            ' try {
//       ...                             '   ...
//       On Error GoTo 0                 ' }
//       GoTo Finally1
//   Catch1:                             ' catch (e) {
//       e_message = Err.Description
//       Resume Caught1
//   Caught1:
//       On Error GoTo 0
//       ...                             '   ...
//   Finally1:                           ' } finally {
//       ...                             '   ...
//
// A `return` inside a `try` with a `finally` sets a flag and goes to the `finally`, which returns
// after its body (a `break` or `continue` too: try-jumps.ts); an error the `try` (or the `catch`) does not handle is raised again after it.
// `throw new Error(m)` is `Err.Raise vbObjectError + 513, , m`.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import type { ExitFrame } from '../frames';
import { atom, stringOut, type Out } from '../syntax';
import { typeNamed } from '../types';
import { ThrownValues } from './thrown';
import { jumpsOut, PendingJumps } from './try-jumps';

const STRING = typeNamed('String');

/** The VBA variables a caught error is kept in. */
interface Caught {
	readonly message: string;
	readonly number: string;
}

export class ErrorSubstitutes {
	/** Catch variables in scope, by TypeScript name. */
	private readonly caught = new Map<string, Caught>();

	private readonly thrown: ThrownValues;

	constructor(private readonly x: ExpressionWriter) {
		this.thrown = new ThrownValues(x, (base, type) => this.declare(base, type));
	}

	private get st() {
		return this.x.st;
	}

	private get proc() {
		return this.x.proc;
	}

	/** The handler an error goes to after this `try`: the enclosing one's, or none. */
	private get outer(): string {
		return this.proc.traps.at(-1) ?? '0';
	}

	/** `e.message` of a caught error (and `e.name`, which VBA does not keep: "Error"). */
	member(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		let o: B.Node = e.object;
		while (
			o.type === 'TSAsExpression' ||
			o.type === 'TSNonNullExpression' ||
			o.type === 'ParenthesizedExpression' ||
			o.type === 'TSTypeAssertion'
		)
			o = o.expression;
		const part = this.thrown.member(e);
		if (part) return part;
		if (o.type !== 'Identifier' || e.computed || e.property.type !== 'Identifier') return null;
		const c = this.caught.get(o.name);
		if (!c || this.proc.lookup(o.name)?.vbaName !== c.message) return null;
		if (e.property.name === 'message') return atom(c.message);
		if (e.property.name === 'name') return stringOut('Error');
		return null;
	}

	/** `throw value`. */
	throwStatement(s: B.ThrowStatement): void {
		const st = this.st;
		const v = s.argument;
		const caught = v.type === 'Identifier' ? this.caught.get(v.name) : undefined;
		let line: string;
		if (
			v.type === 'NewExpression' &&
			v.callee.type === 'Identifier' &&
			v.callee.name === 'Error' &&
			v.arguments.length <= 1
		) {
			// The translator's own form: no substitute.
			const message = v.arguments[0] ? `, , ${this.x.text(v.arguments[0] as B.Expression)}` : '';
			st.line(s, `Err.Raise vbObjectError + 513${message}`);
			return;
		}
		if (this.thrown.used) return this.thrown.throwStatement(s);
		if (caught && this.proc.lookup((v as B.Identifier).name)?.vbaName === caught.message) {
			line = `Err.Raise ${caught.number}, , ${caught.message}`;
		} else {
			const message =
				v.type === 'NewExpression' && v.callee.type === 'Identifier' && /Error$/.test(v.callee.name)
					? v.arguments[0]
						? this.x.sub.library.text(v.arguments[0] as B.Expression).text
						: '""'
					: this.x.sub.library.text(v).text;
			line = `Err.Raise vbObjectError + 513, , ${message}`;
		}
		this.x.ctx.substitute(
			s,
			"throw is Err.Raise (number vbObjectError + 513); what is thrown is kept as the error's Description, as text",
		);
		st.line(s, line);
	}

	/** A hand-written `try`. */
	tryStatement(s: B.TryStatement, tail: boolean): void {
		const st = this.st;
		const proc = this.proc;
		this.x.ctx.substitute(
			s,
			s.finalizer
				? 'try/catch/finally is On Error GoTo with labels; finally runs after the try, the catch, a return or an error they do not handle'
				: "try/catch is On Error GoTo with labels; the catch variable holds the error's Description",
		);
		const names = proc.names;
		const catchLabel = names.fresh('Catch');
		const finallyLabel = names.fresh(s.finalizer ? 'Finally' : 'Tried');
		const outer = this.outer;
		const handler = s.handler;
		const finalizer = s.finalizer;
		// What an unhandled error or a return leaves pending until the finally has run.
		const pending = finalizer ? this.declare('pending', 'Boolean') : null;
		const saved = finalizer
			? {
					number: this.declare('errNumber', 'Long'),
					source: this.declare('errSource', 'String'),
					description: this.declare('errDescription', 'String'),
				}
			: null;
		const waiting = finalizer && this.thrown.used ? this.thrown.wait() : null;
		const keep = (): void => {
			if (waiting) this.thrown.save(waiting);
			this.save(saved, pending);
		};
		const leaves = finalizer && (jumpsOut(s.block) || (!!handler && jumpsOut(handler.body)));
		const jumps = leaves
			? new PendingJumps(this.declare('leaving', 'Integer'), finallyLabel)
			: null;
		// (A `finally` that goes on elsewhere forgets the return, so the next round starts without one.)
		let returning = finalizer && jumpsOut(finalizer) ? this.declare('returning', 'Boolean') : null;
		let returnValue: string | null = null;
		let anyValue = false;

		st.emit(`On Error GoTo ${catchLabel}`);
		this.x.ctx.comments.reached(s.loc?.start.line ?? 0);
		const frame: ExitFrame = {
			depth: proc.loops.length,
			jumpOut: () => [`On Error GoTo ${outer}`],
			...(jumps && { jumpLater: (j) => jumps.leave(j) }),
			writeReturn: (r, value) => {
				if (!finalizer) {
					// The value is worked out with this handler in place; leaving the procedure ends it.
					this.delegateReturn(frame, r);
					return;
				}
				returning ??= this.declare('returning', 'Boolean');
				const lines: string[] = [];
				if (value) {
					anyValue = true;
					returnValue ??= this.declare('returnValue', 'Variant');
					lines.push(this.x.store(returnValue, value, this.x.text(value)));
				}
				st.line(r, ...lines, `${returning} = True`, `GoTo ${finallyLabel}`);
			},
		};
		proc.traps.push(catchLabel);
		proc.exits.push(frame);
		try {
			st.list(s.block.body, false, s.block.loc?.end.line);
		} finally {
			proc.traps.pop();
		}
		st.emit(`On Error GoTo ${outer}`);
		st.emit(`GoTo ${finallyLabel}`);
		st.label(catchLabel);
		if (!handler) {
			keep();
			st.emit(`Resume ${finallyLabel}`);
		}
		const rethrow = finalizer && handler ? names.fresh('Rethrow') : null;
		if (handler) {
			const caughtLabel = names.fresh('Caught');
			proc.scoped(() => {
				const param = handler.param;
				if (param?.type === 'Identifier' && this.thrown.used) this.thrown.take(param, handler.body);
				else if (param?.type === 'Identifier') {
					const c = {
						message: this.declare(`${param.name}Message`, 'String'),
						number: this.declare(`${param.name}Number`, 'Long'),
					};
					st.emit(`${c.message} = Err.Description`);
					st.emit(`${c.number} = Err.Number`);
					this.caught.set(param.name, c);
					proc.bind(param.name, { vbaName: c.message, type: STRING, ref: false });
				}
				st.emit(`Resume ${caughtLabel}`);
				st.label(caughtLabel);
				st.emit(`On Error GoTo ${rethrow ?? outer}`);
				if (rethrow) proc.traps.push(rethrow);
				try {
					st.list(handler.body.body, false, handler.body.loc?.end.line);
				} finally {
					if (rethrow) proc.traps.pop();
				}
				if (rethrow) {
					st.emit(`On Error GoTo ${outer}`);
					st.emit(`GoTo ${finallyLabel}`);
				}
			});
		}
		if (rethrow) {
			st.label(rethrow);
			keep();
			st.emit(`Resume ${finallyLabel}`);
		}
		proc.exits.pop();
		st.label(finallyLabel);
		if (finalizer) {
			st.emit(`On Error GoTo ${outer}`);
			st.list(finalizer.body, false, finalizer.loc?.end.line);
			if (waiting && pending && saved) this.thrown.again(waiting, pending, saved.number);
			if (pending && saved)
				st.emit(
					`If ${pending} Then Err.Raise ${saved.number}, ${saved.source}, ${saved.description}`,
				);
			for (const { test, lines } of jumps?.after((j) => st.loops.jump(j)) ?? []) {
				st.emit(test);
				st.nested(() => lines.forEach((line) => st.emit(line)));
				st.w.line('End If');
			}
			if (returning) {
				st.emit(`If ${returning} Then`);
				const arg = anyValue && returnValue ? this.x.alias(returnValue, null) : null;
				const r = {
					type: 'ReturnStatement',
					argument: arg,
					loc: null,
				} as unknown as B.ReturnStatement;
				st.nested(() => this.delegateReturn(null, r));
				st.w.line('End If');
			}
		}
		this.x.ctx.comments.reached(s.loc?.end.line ?? 0);
		void tail;
	}

	/** Writes a `return` as the frames outside the `try` (or the procedure) write it. */
	private delegateReturn(frame: ExitFrame | null, r: B.ReturnStatement): void {
		const exits = this.proc.exits;
		const index = frame ? exits.indexOf(frame) : -1;
		const removed = index >= 0 ? exits.splice(index) : [];
		try {
			this.st.simple.returnStatement(r, false);
		} finally {
			exits.push(...removed);
		}
	}

	/** Keeps an error to raise again once the finally has run. */
	private save(
		saved: { number: string; source: string; description: string } | null,
		pending: string | null,
	): void {
		if (!saved || !pending) return;
		this.st.emit(`${saved.number} = Err.Number`);
		this.st.emit(`${saved.source} = Err.Source`);
		this.st.emit(`${saved.description} = Err.Description`);
		this.st.emit(`${pending} = True`);
	}

	/** A variable the try needs, declared before it. */
	private declare(base: string, type: string): string {
		const name = this.proc.temp(base);
		this.st.emit(`Dim ${name} As ${type}`);
		if (type === 'Boolean') this.st.emit(`${name} = False`);
		if (type === 'Integer') this.st.emit(`${name} = 0`);
		return name;
	}
}
