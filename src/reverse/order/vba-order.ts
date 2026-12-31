// When Office reads the parts of a VBA expression, as far as an order can be relied on (observed in
// Excel). A bare variable, an item of an array in one, and what is worked out from them in place
// (`Len(s)`, `x + 1`) can be read after a call that stands further right: `i & Inc(i)` reads the new
// `i`, and so does `state.i & Inc(i)` with the variable of a module. A call of a function keeps its
// place in a concatenation or a list of arguments; the calls inside the arguments of another call can
// run ahead of it, and so can the right side of arithmetic: `f() + b.n` reads the member `b.n` of a
// typed object before `f` runs, and `f() & b.n` after it.
import { parseExpression, type Expression } from 'vba-interpreter/lang';

/** Functions Office works out in place, so their operand is read as late as a variable. */
const IN_PLACE =
	/^(?:Len|LenB|InStr|InStrB|StrComp|CStr|CLng|CLngLng|CDbl|CInt|CSng|CCur|CDec|CByte|CBool|CDate|CVar|Abs|Int|Fix|Sgn)$/i;

const parsed = new Map<string, Expression | null>();

/** The expression a text is; null for what is no plain expression (`,` in a list of arguments). */
function read(text: string): Expression | null {
	let e = parsed.get(text);
	if (e === undefined) {
		const { expression, diagnostics } = parseExpression(text);
		e = diagnostics.length ? null : expression;
		if (parsed.size > 2000) parsed.clear();
		parsed.set(text, e);
	}
	return e;
}

/** Whether a name is a variable of the procedure or its module, not a function. */
export type IsVariable = (name: string) => boolean;

const nameOf = (e: Expression): string | null => (e.kind === 'Name' ? e.name.name : null);

/** The parts of an expression, without looking into the calls that keep their place. */
function parts(e: Expression): Expression[] {
	switch (e.kind) {
		case 'Binary':
			return [e.left, e.right];
		case 'Unary':
			return [e.operand];
		case 'Paren':
		case 'TypeOf':
			return [e.expression];
		case 'CallOrIndex':
			return [e.target, ...e.args.flatMap((a) => (a.value ? [a.value] : []))];
		case 'MemberAccess':
			return e.object ? [e.object] : [];
		default:
			return [];
	}
}

const isLiteral = (e: Expression): boolean => /Literal$/.test(e.kind);

/** Whether some of a value may be read after a call on its right. */
export function isLate(
	text: string,
	isVariable: IsVariable,
	/** Whether `state.hits` is the variable of a module: it is read as late as one without the module. */
	isOfModule: (module: string, name: string) => boolean = () => false,
): boolean {
	const ofModule = (e: Expression): boolean => {
		const module = e.kind === 'MemberAccess' && e.object ? nameOf(e.object) : null;
		if (module === null || isVariable(module)) return false;
		return e.kind === 'MemberAccess' && isOfModule(module, e.member.name);
	};
	const late = (e: Expression): boolean => {
		if (ofModule(e)) return true;
		const name = nameOf(e);
		if (name !== null) return isVariable(name);
		if (e.kind === 'CallOrIndex') {
			const called = nameOf(e.target);
			if (called === null)
				return ofModule(e.target) || (late(e.target) && e.target.kind !== 'MemberAccess');
			if (IN_PLACE.test(called)) return parts(e).slice(1).some(late);
			return isVariable(called);
		}
		if (e.kind === 'MemberAccess' || isLiteral(e)) return false;
		return parts(e).some(late);
	};
	const e = read(text);
	return !e || late(e);
}

const ARITHMETIC = /^(?:[-+*/\\^]|Mod|=|<>|<|<=|>|>=|And|Or|Xor|Not|Like|Is)$/i;

/** Whether a value runs a procedure. (A member without arguments is read where it stands.) */
export function hasCalls(text: string, isVariable: IsVariable): boolean {
	const e = read(text);
	return !e || calls(e, isVariable);
}

function calls(e: Expression, isVariable: IsVariable): boolean {
	const called = nameOf(e);
	// (A function without arguments is a name alone, `next`; `vbLf` is a constant.)
	if (called !== null) return !isVariable(called) && !/^vb/i.test(called);
	const within = parts(e);
	if (e.kind === 'CallOrIndex') {
		const name = nameOf(e.target);
		if (name === null || !(IN_PLACE.test(name) || isVariable(name))) return true;
		return within.slice(1).some((p) => calls(p, isVariable));
	}
	// The object of a member can be a module: `TsSupport.ToText`.
	if (e.kind === 'MemberAccess')
		return within.some((p) => p.kind !== 'Name' && calls(p, isVariable));
	return within.some((p) => calls(p, isVariable));
}

/** Whether a value reads a member of an object, which arithmetic can do before a call on its left. */
export function hasMembers(text: string): boolean {
	const has = (e: Expression): boolean => e.kind === 'MemberAccess' || parts(e).some(has);
	const e = read(text);
	return !e || has(e);
}

/** Whether the calls of a value run where the value stands, not ahead of the calls on its left. */
export function isInPlace(
	text: string,
	isVariable: IsVariable,
	/** Whether a procedure has several parameters, whatever a call gives it. */
	takesMany: (name: string) => boolean = () => false,
): boolean {
	// (A member can be a property, which is a call.)
	const runs = (e: Expression): boolean =>
		calls(e, isVariable) || e.kind === 'MemberAccess' || parts(e).some(runs);
	const inPlace = (e: Expression): boolean => {
		const within = parts(e);
		if (e.kind === 'CallOrIndex') {
			const args = within.slice(1);
			const method = e.target.kind === 'MemberAccess' && e.target.object;
			if (method && method.kind !== 'Name' && runs(method) && args.some(runs)) return false;
			// (The object of a method is a parameter as well, and so is one that is left out.)
			const isMethod = method && method.kind === 'Name' && isVariable(method.name.name);
			const name = e.target.kind === 'MemberAccess' ? e.target.member.name : nameOf(e.target);
			const many = args.length > 1 || isMethod || (name !== null && takesMany(name));
			if (many && args.some(runs)) return false;
		}
		if (e.kind === 'Binary' && ARITHMETIC.test(e.operator) && within.some(runs)) return false;
		return within.every(inPlace);
	};
	const e = read(text);
	return !!e && inPlace(e);
}

/** Whether a value is made of temporaries and literals alone, which nothing changes later. */
export function isSettled(text: string, isTemporary: IsVariable): boolean {
	const settled = (e: Expression): boolean => {
		const name = nameOf(e);
		if (name !== null) return isTemporary(name);
		if (e.kind === 'CallOrIndex') {
			const called = nameOf(e.target);
			return called !== null && IN_PLACE.test(called) && parts(e).slice(1).every(settled);
		}
		if (isLiteral(e)) return true;
		return /^(?:Binary|Unary|Paren)$/.test(e.kind) && parts(e).every(settled);
	};
	const e = read(text);
	return !!e && settled(e);
}
