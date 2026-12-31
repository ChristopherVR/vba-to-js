// The runtime facade generated code receives as `$`: assembled from the runtime services
// (`runtime.ts`) and frozen. Its members are exactly the ABI list (`abi/runtime-abi.ts`);
// `runtime.test.ts` checks that.
import {
	extendedDouble,
	negateDouble,
	intrinsicDouble,
	finishDouble,
	doubleOperand,
	finishCurrency,
	typeIs,
	collectionObject,
	EMPTY,
	EMPTY_STR,
	FALSE,
	MISSING,
	NOTHING,
	NULL,
	NULL_STR,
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
	type MaybePromise,
	type Ref,
	type Value,
	type VbaArray,
	lsetRecord,
	VbaRuntimeError,
} from 'vba-interpreter/runtime';
import { VbaCompileError } from 'vba-interpreter/exec';
import type { RtMember } from '../abi/runtime-abi';
import { decodeSig } from '../abi/signature';
import {
	Adapter,
	isRef,
	ofOtherType,
	type LateArg,
	type LateNamed,
	type NativeProc,
} from './adapt';
import { classFacts, eachBad, instanceOf, setv } from './class-values';
import type { ClassInstance } from './classes';
import { errHostObject } from './errors';
import type { Handler } from './event-calls';
import { checkSingle, narrowed } from './convert';
import { EventSlot, raiseEvent } from './events';
import { byName } from './call-by-name';
import {
	type BrokenCursor,
	brokenEach,
	refuseElements,
	each,
	freeEach,
	forBound,
	forContinues,
	forType,
} from './loops';
import type { Reach } from './let';
import { ConvertedRef, LentRef, writeBack } from './held-cell';
import { isObjectPlace } from './addresses';
import { hf, hs } from './lifetime';
import { whileAllHeld } from './holding';
import { heldBy } from './pins';
import { named, namedRef } from './host-arguments';
import { indexed, ObjectAccess, isP, objectOf, sy } from './objects';
import { readRef } from './lazy';
import { putRef } from './object-let';
import { ParamArray } from './param-array';
import { createLibrary } from './library';
import { newLibraryObject } from './library-objects';
import { ownObject } from './library-arguments';
import { refArgument } from './ref-arg';
import { StringStatements } from './strings';
import type { RuntimeServices } from './runtime';

const ZERO = vInt(0);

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
		debugger: debug,
	} = s;
	const strs = new StringStatements(s.session);
	const errObj = vObj(ownObject(errHostObject(s.session.err, s.session), 'err'));
	const dbgObj = vObj(ownObject(dbg.object(), 'debug'));
	/**
	 * An operation that can reach the host. A procedure that goes on after awaiting another one may
	 * find the run marked as waiting (its caller parked its whole call), which it no longer is.
	 */
	const reach =
		<A extends unknown[], R>(use: (...args: A) => R) =>
		(...args: A): R => {
			s.guard.resume();
			return use(...args);
		};
	const callBy = byName(s.session, s.guard.awaits);
	const facade: Record<RtMember, unknown> = {
		E: EMPTY,
		NUL: NULL,
		NOTHING,
		TRUE,
		FALSE,
		MISSING,
		ES: EMPTY_STR,
		NS: NULL_STR,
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
		letSng: conv.letSng,
		sgD: narrowed,
		ckSng: checkSingle,
		dToInt: conv.dToInt,
		dToLng: conv.dToLng,
		ckInt: conv.ckInt,
		ckLng: conv.ckLng,
		ckDbl: conv.ckDbl,
		extendedDouble,
		negateDouble,
		intrinsicDouble,
		finishDouble,
		doubleOperand: (v: Value) => doubleOperand(v, s.session),
		finishCurrency,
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
		toDate: ops.toDate,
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
		// Written out, as every call to the host goes through them: gathering arguments costs more.
		mget: (v: Value, name: string, args: readonly LateArg[], names?: LateNamed) => {
			s.guard.resume();
			return o.mget(s.life.first(v), name, args, names);
		},
		mcall: (v: Value, name: string, args: readonly LateArg[], names?: LateNamed) => {
			s.guard.resume();
			return o.mcall(s.life.first(v), name, args, names);
		},
		mlet: reach(o.mlet),
		// Reading a value reaches the host only for an object: these two are on the hot path.
		lv: (v: Value) => {
			if (v.vt === 9) s.guard.resume();
			return s.lets.lv(v);
		},
		ldef: reach(s.lets.ldef),
		ldefR: reach(s.lets.ldefR),
		mset: reach(o.mset),
		idx: reach((v: Value, args: readonly Value[], names?: LateNamed) =>
			o.idx(v, args, st.ix, names),
		),
		/** `v(args)` passed ByRef: the element itself when `v` holds an array, else a copy. */
		idxRef: reach((v: Value, args: readonly Value[], names?: LateNamed) => {
			if (v.vt === 8192)
				return indexed(args, st.ix, (at) => s.guard.pins.elem(v.v, at), s.guard.awaits, v);
			const r = o.idx(v, args, st.ix, names);
			return isP(r) ? r.then(st.tmp) : st.tmp(r);
		}),
		/** The same for a parameter that is a Variant, which locks the array. */
		idxHold: reach((v: Value, args: readonly Value[], names?: LateNamed) => {
			if (v.vt === 8192)
				return indexed(args, st.ix, (at) => s.guard.pins.locked(v.v, at), s.guard.awaits, v);
			const r = o.idx(v, args, st.ix, names);
			return isP(r) ? r.then(st.tmp) : st.tmp(r);
		}),
		/**
		 * `v(args)` given to a ByRef parameter of type `vt` that travels by value: an element of
		 * another type comes as the reference `$.back` stores the converted value through.
		 */
		idxTo: reach((v: Value, args: readonly Value[], vt: number, names?: LateNamed) => {
			if (v.vt !== 8192) return o.idx(v, args, st.ix, names);
			const only = args[0];
			if (args.length === 1 && only && only.vt === 3) {
				const x = v.v.get([only.v]);
				if (x.vt === vt) return x;
			}
			return indexed<Value | Ref>(
				args,
				st.ix,
				(at) => {
					const x = v.v.get(at);
					if (x.vt === vt) return x;
					return refArgument(s.adapter, st.elemRef(v.v, at), vt, undefined, true);
				},
				s.guard.awaits,
				v,
			);
		}),
		/** The value of what `$.idxTo` gave. */
		valOf: (x: LateArg): Value => (isRef(x) ? x.get() : x),
		idxLet: reach(
			(
				v: Parameters<ObjectAccess['idxLet']>[0],
				args: Parameters<ObjectAccess['idxLet']>[1],
				value: Parameters<ObjectAccess['idxLet']>[2],
				basic?: boolean,
				names?: LateNamed,
				reached?: Reach,
			) => o.idxLet(v, args, value, st.ix, basic ?? false, names, reached),
		),
		idxSet: reach(
			(
				v: Parameters<ObjectAccess['idxSet']>[0],
				args: Parameters<ObjectAccess['idxSet']>[1],
				value: Parameters<ObjectAccess['idxSet']>[2],
				names?: LateNamed,
				reached?: Reach,
			) => o.idxSet(v, args, value, st.ix, names, reached),
		),
		dvn: (v: Value) => {
			if (v.vt === 9) s.guard.resume();
			return o.dvn(v);
		},
		callBy: reach((v: Value, name: Value, type: Value, args: readonly LateArg[]) =>
			callBy(v, name, type, args),
		),
		dv: (v: Value) => {
			if (v.vt !== 9) return v;
			s.guard.resume();
			return o.dv(v);
		},
		isP,
		named,
		namedRef,
		objectOf,
		// A debugger may read what generated code points at, never what a host passes.
		ref: debug ? (...args: Parameters<typeof st.ref>) => debug.own(st.ref(...args)) : st.ref,
		refN: debug ? (...args: Parameters<typeof st.refN>) => debug.own(st.refN(...args)) : st.refN,
		refO: debug ? (...args: Parameters<typeof st.refO>) => debug.own(st.refO(...args)) : st.refO,
		rd: readRef,
		/** An object variable for a ByRef Variant parameter, which the call gives it back. */
		lent: (ref: Ref): Ref => (isObjectPlace(ref) ? new LentRef(ref, ref.get()) : ref),
		wr: putRef,
		wrAt: (a: VbaArray, at: readonly number[], v: Value): MaybePromise<void> =>
			a instanceof ParamArray ? a.storeAt(at, v) : a.set(at, v),
		elN: st.elN,
		tmp: st.tmp,
		refArg: (ref: Ref, vt: number, name: string | undefined, checked: boolean) =>
			refArgument(s.adapter, ref, vt, name, checked),
		elemRef: st.elemRef,
		fieldRef: st.fieldRef,
		fieldN: st.fieldN,
		ix: st.ix,
		ixD: st.ixD,
		/** Several indexes of an array, evaluated before any of them is converted. */
		ixs: reach((args: readonly Value[]) => indexed(args, st.ix, (at) => at, s.guard.awaits)),
		arr: st.arr,
		arrOf: st.arrOf,
		pArr: (args: readonly LateArg[]) => st.pArr(args.map(s.guard.pins.standing) as LateArg[]),
		keep: s.guard.pins.keep,
		keptEl: s.guard.pins.kept,
		stand: (args: readonly LateArg[]) => args.map(s.guard.pins.standing),
		whole: st.whole,
		arrayOf: st.arrayOf,
		redim: st.redim,
		redimV: st.redimV,
		assignArr: st.assignArr,
		arrFor: st.arrFor,
		udt: st.udt,
		newUdt: st.newUdt,
		errObj,
		dbgObj,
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
		stop: (): void => {
			// A debugger has paused here already.
			if (!debug?.active) er.stop();
		},
		print: dbg.print,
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
			s.life.on
				? whileAllHeld(args.map(heldBy), () => raiseEvent(self, name, args))
				: raiseEvent(self, name, args),
		eventSlot: () => new EventSlot(s.entry, s.events, s.connections),
		handlers: (entries: readonly unknown[]) => handlerMap(s.adapter, entries),
		each,
		eachBroken: brokenEach,
		eachFree: freeEach,
		eachFails: ({ code = 92 }: BrokenCursor) => er.raise(code),
		eachTakes: (ref: Ref, broken?: BrokenCursor) => {
			if (ofOtherType(ref)) refuseElements(broken);
		},
		forCont: (counter: Value, end: Value, step: Value, basic?: boolean) =>
			forContinues(ops.cmp, counter, end, ops.cmp(step, ZERO, 2) ?? 0, basic),
		forType,
		forAs: (vt: number, v: Value) => forBound(vt, v, s.session),
		/** A step has to be a number before the loop starts (94 for Null). */
		forStep: (step: Value): Value => {
			conv.toDbl(step);
			return step;
		},
		midSet: strs.midSet,
		midBSet: strs.midBSet,
		lset: strs.lset,
		/** `LSet a = b` between records: copies b's memory image into a (the runtime's rule). */
		udtArg: st.udtArg,
		udtInto: st.udtInto,
		lsetRec: (target: Value, source: Value): void => {
			if (target.vt !== 36) throw new VbaRuntimeError(13);
			lsetRecord(target.v, source);
		},
		rset: strs.rset,
		nuls: (n: number): Value => {
			if (!Number.isInteger(n) || n < 1 || n > 65_526) throw new VbaRuntimeError(5);
			return vStr('\0'.repeat(n));
		},
		setv,
		eachBad,
		/** Calls a method of `v`, found to be no object only once the arguments have run. */
		callOn: <T>(method: (...args: unknown[]) => T, v: Value, args: readonly unknown[]): T =>
			method(instanceOf(v), ...args),
		/** The same, `v` having been evaluated after the arguments, since position `mark`. */
		callLast: <T>(
			method: (...args: unknown[]) => T,
			args: readonly unknown[],
			mark: number,
			v: Value,
			stores: number,
		): T => {
			if (stores < 0 || !s.life.on) {
				s.life.receiver(v, args, mark);
				return method(instanceOf(v), ...args);
			}
			const given = args.slice(0, -1);
			const value = args.at(-1);
			s.life.receiver(v, given, mark, value);
			s.life.stores.begin(v, given, value, stores);
			const result = method(instanceOf(v), ...args);
			const ran = (r: unknown): unknown => (s.life.stores.ran(given, value), r);
			return (isP(result) ? result.then(ran) : ran(result)) as T;
		},
		last: (args: readonly unknown[], mark: number, v: Value, value?: Value, stores = 0): Value => {
			s.life.receiver(v, args, mark);
			if (value) s.life.stores.begin(v, args, value, stores);
			return v;
		},
		mk: () => s.life.mark,
		global: g.global,
		gget: reach(g.gget),
		gcall: reach(g.gcall),
		glet: reach(g.glet),
		dyn: reach(g.dyn),
		dynLet: reach(g.dynLet),
		dynRef: reach(g.dynRef),
		// In Excel a Variant that holds no object is not of the class; only Nothing is an error.
		typeIs: (v: Value, name: string) => v.vt === 9 && typeIs(v, name, classFacts),
		B: createLibrary(s.session, s.guard.awaits),
		fk: s.addresses.fk,
		vk: s.addresses.vk,
		kr: s.addresses.kr,
		varPtr: s.addresses.varPtr,
		strPtr: s.addresses.strPtr,
		objPtr: s.addresses.objPtr,
		procPtr: s.addresses.procPtr,
		notArr: s.addresses.notArr,
		defDll: s.declares.defDll,
		dll: s.declares.dll,
		newLib: (name: string, own: string): MaybePromise<Value> =>
			newLibraryObject(s.session, name) ?? g.create(own),
		newData: s.structs.create,
		lazyForm: s.forms.lazyForm,
		uf: s.forms.use,
		ufo: s.forms.useAlias,
		ufi: s.forms.skipInitialize,
		load: s.forms.load,
		unload: s.forms.unload,
		hostEvents: s.hostEvents.deliver,
		lb: st.lb,
		made: reach((ref: Ref): MaybePromise<Ref> => {
			const v = readRef(ref);
			return isP(v) ? v.then(() => ref) : ref;
		}),
		ub: st.ub,
		self: (v: Value) => instanceOf(s.life.first(v)),
		newColl: () => vObj(ownObject(collectionObject(s.session), 'collection')),
		sy,
		sw: s.life.sw,
		hs,
		hf,
		ws: s.life.ws,
		hd: s.life.hd,
		rl: s.life.rl,
		tmpO: s.life.tmpO,
		hold: s.life.hold,
		rlArg: s.life.rlArg,
		rlUp: s.life.rlUp,
		gc: s.life.gc,
		gcErr: s.life.gcErr,
		hdr: s.life.hdr,
		fOpen: s.files.open,
		fClose: s.files.close,
		fPrint: s.files.print,
		fWrite: s.files.write,
		fInput: s.files.input,
		fLine: s.files.lineInput,
		fGet: s.files.get,
		fPut: s.files.put,
		fSeek: s.files.seek,
		fLock: s.files.lock,
		fWidth: s.files.width,
		fName: s.files.name,
		pinE: s.guard.pins.elem,
		pinF: s.guard.pins.field,
		hw: s.guard.pins.lend,
		uh: s.guard.pins.unlend,
		ha: s.guard.pins.array,
		hc: s.guard.pins.receiver,
		hx: s.guard.pins.returned,
		hv: s.guard.pins.argument,
		hr: s.guard.pins.taken,
		ho: s.guard.pins.handed,
		bd: s.guard.pins.bound,
		ul: s.guard.pins.loosen,
		lk: s.guard.pins.relock,
		fr: s.guard.pins.called,
		back: <T>(result: T, ref: unknown, ...more: readonly unknown[]): T =>
			more.length > 0 || ref instanceof ConvertedRef
				? writeBack(result, [ref, ...more], s.life.replaced)
				: result,
		autoEl: st.autoEl,
		pinN: s.guard.pins.elem,
		// Only debug builds use these.
		dbg: debug?.enter.bind(debug),
		dbgDef: debug?.define.bind(debug),
	};
	return Object.freeze(facade);
}

/** `[event, nativeFn, sig, event, nativeFn, sig, ...]` as a map of late-bound handlers. */
function handlerMap(adapter: Adapter, entries: readonly unknown[]): ReadonlyMap<string, Handler> {
	const map = new Map<string, Handler>();
	for (let i = 0; i + 2 < entries.length; i += 3) {
		const name = String(entries[i]).toLowerCase();
		const sig = decodeSig(String(entries[i + 2]));
		const proc = adapter.lateBound(entries[i + 1] as NativeProc, sig, true);
		map.set(name, { name, params: sig.params.length, proc });
	}
	return map;
}
