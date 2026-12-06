// The runtime facade generated code receives as `$`. It is assembled from the runtime services
// (each a small class with one job) and frozen. Its members are exactly the ABI list
// (`abi/runtime-abi.ts`); `runtime.test.ts` checks that. This module and the services are the only
// place generated code meets `vba-interpreter/runtime`, so a runtime API change lands here.
import {
	createSession,
	ForEachCursor,
	typeIs,
	newCollection,
	EMPTY,
	EMPTY_STR,
	FALSE,
	MISSING,
	NOTHING,
	NULL,
	TRUE,
	vBool,
	vByte,
	vCur,
	vDate,
	vDbl,
	vDec,
	vErr,
	vInt,
	vLLng,
	vLng,
	vObj,
	vSng,
	vStr,
	type Ref,
	type Value,
	lsetRecord,
	VbaRuntimeError,
	type SessionOptions,
	type VbaObject,
	type VbaSession,
} from 'vba-interpreter/runtime';
import {
	VbaCompileError,
	type CancelSources,
	type VbaExecLimits,
	type VbaProgramDiagnostic,
} from 'vba-interpreter/exec';
import type { RtMember } from '../abi/runtime-abi';
import { decodeSig } from '../abi/signature';
import { Adapter, type LateProc, type NativeProc } from './adapt';
import { classFacts, instanceOf, type ClassInstance } from './classes';
import { Conversions } from './convert';
import { DebugOutput } from './debug';
import { errHostObject, ErrorFlow } from './errors';
import { EventSlot, raiseEvent } from './events';
import { GlobalScope } from './globals';
import { Lifetimes } from './lifetime';
import { RunSlot } from './guard';
import { forContinues } from './loops';
import { named, ObjectAccess, isP, objectOf, sy } from './objects';
import { Operators } from './ops';
import { ProgramRegistry } from './registry';
import { createLibrary } from './library';
import { Storage } from './storage';
import { StringStatements } from './strings';

const ZERO = vInt(0);

export interface RuntimeOptions {
	readonly session?: SessionOptions;
	readonly limits: VbaExecLimits;
	readonly globals?: Readonly<Record<string, VbaObject>>;
	readonly globalObject?: VbaObject;
	readonly documentObjects?: Readonly<Record<string, VbaObject>>;
	/** How runs are cancelled from outside, and when a long computation yields. */
	readonly cancel?: CancelSources;
	/** Count object references for Class_Terminate (some class declares one). */
	readonly lifetimes?: boolean;
}

/** The services behind the facade; the loader keeps them to drive runs. */
export class RuntimeServices {
	readonly session: VbaSession;
	readonly conv: Conversions;
	readonly ops: Operators;
	readonly objects = new ObjectAccess();
	readonly storage: Storage;
	readonly errors: ErrorFlow;
	readonly debug: DebugOutput;
	readonly guard: RunSlot;
	readonly adapter: Adapter;
	readonly registry: ProgramRegistry;
	readonly globals: GlobalScope;
	readonly life: Lifetimes;
	/** The first compile error of each module that has one, by lower-cased module name. */
	readonly compileErrors = new Map<string, VbaProgramDiagnostic>();

	constructor(readonly options: RuntimeOptions) {
		this.guard = new RunSlot(options.limits, options.cancel ?? {});
		this.session = createSession({
			...options.session,
			limits: options.limits,
			meter: this.guard,
		});
		const env = this.session;
		this.conv = new Conversions(env);
		this.ops = new Operators(env);
		this.life = new Lifetimes(options.lifetimes ?? false, this.guard, this.session.err);
		this.storage = new Storage(this.conv, env, this.life.on);
		this.errors = new ErrorFlow(this.session.err);
		this.debug = new DebugOutput(this.session);
		this.adapter = new Adapter(this.conv);
		this.registry = new ProgramRegistry(this.adapter, options.documentObjects ?? {}, this.life);
		this.globals = new GlobalScope(options.globals ?? {}, options.globalObject);
	}
}

/** Builds the frozen `$` object for one program. */
export function createFacade(s: RuntimeServices): Readonly<Record<RtMember, unknown>> {
	const {
		conv,
		ops,
		objects: o,
		storage: st,
		errors: er,
		debug: dbg,
		registry: reg,
		globals: g,
	} = s;
	const strs = new StringStatements(s.session, conv);
	const errObj = vObj(errHostObject(s.session.err, s.session));
	const facade: Record<RtMember, unknown> = {
		E: EMPTY,
		NUL: NULL,
		NOTHING,
		TRUE,
		FALSE,
		MISSING,
		ES: EMPTY_STR,
		vInt,
		vLng,
		vSng,
		vDbl,
		vCur,
		vDate,
		vStr,
		vBool,
		vByte,
		vLLng,
		vDec,
		vErr,
		vObj,
		vArr: st.vArr,
		toInt: conv.toInt,
		toLng: conv.toLng,
		toDbl: conv.toDbl,
		toStr: conv.toStr,
		toBool: conv.toBool,
		letAs: conv.letAs,
		dToInt: conv.dToInt,
		dToLng: conv.dToLng,
		ckInt: conv.ckInt,
		ckLng: conv.ckLng,
		ckDbl: conv.ckDbl,
		numStr: conv.numStr,
		boolStr: conv.boolStr,
		strNum: conv.strNum,
		fixLen: conv.fixLen,
		boolNum: conv.boolNum,
		copy: st.copy,
		box: s.adapter.box,
		unbox: s.adapter.unbox,
		add: ops.add,
		sub: ops.sub,
		mul: ops.mul,
		div: ops.div,
		idiv: ops.idiv,
		mod: ops.mod,
		pow: ops.pow,
		neg: ops.neg,
		cat: ops.cat,
		eq: ops.eq,
		ne: ops.ne,
		lt: ops.lt,
		le: ops.le,
		gt: ops.gt,
		ge: ops.ge,
		and: ops.and,
		or: ops.or,
		xor: ops.xor,
		eqv: ops.eqv,
		imp: ops.imp,
		not: ops.not,
		like: ops.like,
		is: ops.is,
		cond: ops.cond,
		cmp: ops.cmp,
		catS: ops.catS,
		divN: ops.divN,
		idivN: ops.idivN,
		modN: ops.modN,
		cmpS: ops.cmpS,
		band: ops.band,
		bor: ops.bor,
		mget: o.mget,
		mcall: o.mcall,
		mlet: o.mlet,
		mset: o.mset,
		idx: (v: Parameters<ObjectAccess['idx']>[0], args: Parameters<ObjectAccess['idx']>[1]) =>
			o.idx(v, args, st.ix),
		/** `v(args)` passed ByRef: the element itself when `v` holds an array, else a copy. */
		idxRef: (v: Value, args: readonly Value[]) => {
			if (v.vt === 8192) return st.elemRef(v.v, args.map(st.ix));
			const r = o.idx(v, args, st.ix);
			return isP(r) ? r.then(st.tmp) : st.tmp(r);
		},
		idxLet: (
			v: Parameters<ObjectAccess['idxLet']>[0],
			args: Parameters<ObjectAccess['idxLet']>[1],
			value: Parameters<ObjectAccess['idxLet']>[2],
		) => o.idxLet(v, args, value, st.ix),
		dv: o.dv,
		isP,
		named,
		objectOf,
		ref: st.ref,
		tmp: st.tmp,
		elemRef: st.elemRef,
		fieldRef: st.fieldRef,
		ix: st.ix,
		ixD: st.ixD,
		arr: st.arr,
		arrOf: st.arrOf,
		arrayOf: st.arrayOf,
		redim: st.redim,
		redimV: st.redimV,
		assignArr: st.assignArr,
		udt: st.udt,
		newUdt: st.newUdt,
		errObj,
		oeState: er.oeState,
		onError: er.onError,
		onErrorSet: er.onErrorSet,
		onErrorClear: er.onErrorClear,
		resume: er.resume,
		leaveFrame: er.leaveFrame,
		raise: er.raise,
		gosubDeep: er.gosubDeep,
		broken: (module: string): never => {
			const d = s.compileErrors.get(module.toLowerCase());
			if (!d) throw new VbaRuntimeError(51, `Module ${module} cannot run`);
			throw new VbaCompileError(d);
		},
		end: er.end,
		stop: er.stop,
		print: dbg.print,
		dassert: dbg.assert,
		pv: dbg.pv,
		psep: dbg.psep,
		pspc: dbg.pspc,
		ptab: dbg.ptab,
		guard: s.guard,
		defClass: reg.defClass,
		defMember: reg.defMember,
		defField: reg.defField,
		pre: reg.pre,
		defProc: reg.defProc,
		defDoc: reg.defDoc,
		defInit: reg.defInit,
		newObj: reg.newObj,
		raiseEvent: (self: ClassInstance, name: string, args: readonly Ref[]) =>
			raiseEvent(self, name, args),
		eventSlot: () => new EventSlot(),
		handlers: (entries: readonly unknown[]) => handlerMap(s.adapter, entries),
		each: (v: ConstructorParameters<typeof ForEachCursor>[0]) => new ForEachCursor(v),
		eachBroken: () => ForEachCursor.broken(),
		forCont: (counter: Value, end: Value, step: Value) =>
			forContinues(ops.cmp, counter, end, ops.cmp(step, ZERO, 2) ?? 0),
		midSet: strs.midSet,
		lset: strs.lset,
		/** `LSet a = b` between records: copies b's memory image into a (the runtime's rule). */
		udtInto: st.udtInto,
		lsetRec: (target: Value, source: Value): void => {
			if (target.vt !== 36) throw new VbaRuntimeError(13);
			lsetRecord(target.v, source);
		},
		rset: strs.rset,
		nuls: (n: number): Value => vStr(String.fromCharCode(0).repeat(Math.max(0, n))),
		setv: (v: Value): Value => {
			if (v.vt !== 9) throw new VbaRuntimeError(424);
			return v;
		},
		global: g.global,
		gget: g.gget,
		gcall: g.gcall,
		glet: g.glet,
		dyn: g.dyn,
		dynLet: g.dynLet,
		typeIs: (v: Value, name: string) => typeIs(v, name, classFacts),
		B: createLibrary(s.session),
		lb: st.lb,
		ub: st.ub,
		self: instanceOf,
		newColl: () => newCollection(s.session),
		sy,
		sw: s.life.sw,
		ws: s.life.ws,
		hd: s.life.hd,
		rl: s.life.rl,
		esc: s.life.esc,
		gc: s.life.gc,
		gcErr: s.life.gcErr,
		pinE: s.guard.pins.elem,
		pinT: s.guard.pins.temp,
		autoEl: st.autoEl,
	};
	return Object.freeze(facade);
}

/** `[event, nativeFn, sig, event, nativeFn, sig, ...]` as a map of late-bound handlers. */
function handlerMap(adapter: Adapter, entries: readonly unknown[]): ReadonlyMap<string, LateProc> {
	const map = new Map<string, LateProc>();
	for (let i = 0; i + 2 < entries.length; i += 3) {
		const name = String(entries[i]).toLowerCase();
		map.set(
			name,
			adapter.lateBound(entries[i + 1] as NativeProc, decodeSig(String(entries[i + 2])), true),
		);
	}
	return map;
}
