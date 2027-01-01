// VBA's built-in objects for translated code: `Err` (over the session's Err object, so Raise and
// the trapped-error bookkeeping are the runtime's), `Debug` (Print with VBA's print zones) and
// `Collection` (over the runtime's CollectionState: 1-based, text-compare keys, VBA's errors).
import { brokenLoop } from './broken-loop';
import {
	CollectionState,
	VbaAbort,
	debugAssert,
	debugPrint,
	flushDebug,
	printLine,
	type VbaSession,
	notSupported,
	scalar,
	toVbaError,
	type PrintPart,
	VbaRuntimeError,
} from 'vba-interpreter/runtime';
import { captureError, ErrorFrame } from './errors';
import { isUnhandled } from './form-registry';
import { registerCell, replace } from './counted';
import { endLifetimes, escapeReference } from './lifetime';
import { owners } from './references';
import type { Ref } from './types';
import { session } from './session';
import { fromVariant, toValue, type Variant } from './values';

/** A variable declared As New starts empty. Set replaces the reference without reading it. */
export function autoNew<T extends object>(create: () => T): Ref<T> {
	let current: T | null = null;
	let creating = false;
	const cell = {
		get value(): T {
			if (current !== null) return current;
			if (creating) throw new VbaRuntimeError(28);
			creating = true;
			try {
				current = replace(create(), current);
				return current;
			} finally {
				creating = false;
			}
		},
		set value(next: T) {
			current = replace(next, current);
		},
	};
	registerCell(cell, () => current);
	return cell;
}

const defaultInstances = new WeakMap<object, WeakMap<object, Ref<object>>>();

/** VB_PredeclaredId gives a class name a lazy default instance for the active session. */
export function predeclared<T extends object>(ctor: new () => T): T {
	const key = session();
	let cells = defaultInstances.get(key);
	if (!cells) {
		cells = new WeakMap();
		defaultInstances.set(key, cells);
	}
	let cell = cells.get(ctor);
	if (!cell) {
		cell = autoNew(() => escapeReference(new ctor()));
		cells.set(ctor, cell);
	}
	return cell.value as T;
}

/** VBA's `Err` object. */
export const Err = {
	/** What `TypeName(Err)` gives. */
	constructor: { name: 'ErrObject' },
	frame: (): ErrorFrame => new ErrorFrame(),
	get Number(): number {
		return session().err.number;
	},
	set Number(n: number) {
		session().err.number = n;
	},
	/** The default member, `Number`: what `Err` gives where a value is needed. */
	get _Default(): number {
		return session().err.number;
	},
	set _Default(n: number) {
		session().err.number = n;
	},
	get Description(): string {
		return session().err.description;
	},
	set Description(text: string) {
		session().err.description = text;
	},
	get Source(): string {
		return session().err.source;
	},
	set Source(text: string) {
		session().err.source = text;
	},
	get HelpFile(): string {
		return session().err.helpFile;
	},
	set HelpFile(text: string) {
		session().err.helpFile = text;
	},
	get HelpContext(): number {
		return session().err.helpContext;
	},
	set HelpContext(context: number) {
		session().err.helpContext = context;
	},
	get LastDllError(): number {
		return session().err.lastDllError;
	},
	/** `Err.Raise number, [source], [description], [helpFile], [helpContext]`. */
	Raise(
		number: Variant,
		source?: Variant,
		description?: Variant,
		helpFile?: Variant,
		helpContext?: Variant,
	): never {
		// Objects give their default members in the order of the arguments, before any is converted.
		const v = (x: Variant) => (x === undefined ? undefined : scalar(toValue(x)));
		const s = session();
		return s.err.raise(
			scalar(toValue(number)),
			v(source),
			v(description),
			v(helpFile),
			v(helpContext),
			s,
		);
	},
	/** The `Error number` statement: unlike `Err.Raise`, it keeps nothing of what Err held. */
	raiseStatement(number: number): never {
		throw new VbaRuntimeError(number);
	},
	/** `Err.Clear`. */
	Clear(): void {
		session().err.clear();
	},
	/**
	 * Records an error a `catch` block trapped, as an `On Error` handler does, and returns it. An
	 * `End` or an abort is rethrown: no handler may trap it.
	 */
	capture(e: unknown, recover?: () => void): VbaRuntimeError {
		const err = session().err;
		const failure = captureError(e);
		if (recover) {
			recover();
			err.clear();
		}
		return failure;
	},
	/** A handler that always finishes with Resume Next, also within a loop. */
	nextHandler(recover: () => void): () => void {
		session().err.clear();
		return recover;
	},
	/** On Error Resume Next enters the body following a failed If or loop test. */
	resumeTest(test: () => boolean, recover?: () => void): boolean {
		try {
			return test();
		} catch (e) {
			Err.capture(e, recover);
			return true;
		}
	},
	/** On Error Resume Next enters a With block whose object failed: it has none (error 91). */
	resumeSubject<T>(subject: () => T, recover?: () => void): T {
		try {
			return subject();
		} catch (e) {
			Err.capture(e, recover);
			return null as T;
		}
	},
	/** On Error Resume Next runs the body of a For Each whose collection fails once, with `item`. */
	resumeItems<T>(
		items: () => Iterable<T>,
		recover?: () => void,
		item: readonly T[] = [],
	): Iterable<T> {
		try {
			return items();
		} catch (e) {
			Err.capture(e, recover);
			return brokenLoop(item, e);
		}
	},
};

/** `Print` list separators and positions for `Debug.Print`. */
const ZONE: PrintPart = { sep: ',' };
const KEEP: PrintPart = { sep: ';' };

/** `Spc(n)` in a `Debug.Print` list. */
export const Spc = (n: number): PrintPart => ({ spc: n });
/** `Tab(n)` (or `Tab` for the next print zone) in a `Debug.Print` list. */
export const Tab = (n?: number): PrintPart => ({ tab: n });

export const isPart = (x: unknown): x is PrintPart =>
	x === ZONE || x === KEEP || (typeof x === 'object' && x !== null && ('spc' in x || 'tab' in x));

/**
 * Writes a print list. An item that has no text (an array, an object without a default member)
 * raises its error when its turn comes: the items ahead of it are out by then.
 */
export function printItems(
	items: readonly Variant[],
	write: (parts: readonly PrintPart[]) => void,
): void {
	const parts: PrintPart[] = [];
	try {
		for (const x of items) parts.push(isPart(x) ? x : { value: toValue(x) });
		write(parts);
	} catch (e) {
		const failing = parts.findIndex((p) => 'value' in p && !hasText(p));
		// (None of them when one could not be read, or when the file is not open.)
		const isRead = parts.length === items.length;
		const ahead = failing < 0 ? (isRead ? [] : parts) : parts.slice(0, failing);
		const last = ahead.at(-1);
		if (last) write('sep' in last ? ahead : [...ahead, KEEP]);
		throw e;
	}
}

function hasText(part: PrintPart): boolean {
	try {
		printLine([part], session());
		return true;
	} catch {
		return false;
	}
}

const flushing = new WeakSet<VbaSession>();

/** A line the program leaves open is printed once it has returned to its caller. */
export function flushLater(s: VbaSession): void {
	if (flushing.has(s)) return;
	flushing.add(s);
	void Promise.resolve().then(() => {
		flushing.delete(s);
		flushDebug(s);
	});
}

/** VBA's `Debug` object. */
export const Debug = {
	/** `,` in a Print list: move to the next 14-column print zone. */
	Zone: ZONE,
	/** A trailing `;` in a Print list. */
	Keep: KEEP,
	/**
	 * `Debug.Print a; b`: the items with no space between (numbers carry their sign space), to the
	 * session's debug sink. `Debug.Zone`, `Spc(n)` and `Tab(n)` position the text.
	 */
	Print(...items: Variant[]): void {
		const s = session();
		printItems(items, (parts) => debugPrint(s, parts));
		if (s.debugLine?.open) flushLater(s);
	},
	/** `Debug.Assert condition`. */
	Assert(condition: boolean): void {
		debugAssert(session(), condition);
	},
};

/** VBA's `Collection`: 1-based items with optional, case-insensitive string keys. */
export class Collection implements Iterable<Variant> {
	private readonly state = new CollectionState(session());

	constructor() {
		owners.set(this, this.state);
	}

	/** `c.Add item, [key], [before], [after]`. */
	Add(item: Variant, key?: Variant, before?: Variant, after?: Variant): void {
		const v = (x: Variant) => (x === undefined ? undefined : toValue(x));
		this.state.add(toValue(item), v(key), v(before), v(after));
	}

	/** `c.Count`. */
	get Count(): number {
		return this.state.entries.length;
	}

	/** `c.Item(index)` or `c(index)`: by 1-based position or by key. */
	Item(index: Variant): Variant {
		return fromVariant(this.state.item(toValue(index)));
	}

	/** `c.Remove index`. */
	Remove(index: Variant): void {
		this.state.remove(toValue(index));
	}

	/** `For Each x In c`. */
	get _NewEnum(): Iterable<Variant> {
		return this[Symbol.iterator]();
	}

	/** The items in order. One added or removed during the loop counts, as in Excel. */
	*[Symbol.iterator](): IterableIterator<Variant> {
		for (const v of this.state.enumerate()) yield fromVariant(v);
	}
}

/** The `End` statement: stops the whole program; no error handler can trap it. */
export function End(): never {
	endLifetimes();
	throw new VbaAbort('end');
}

/**
 * A VBA statement the translator could not express in TypeScript. It raises error 445 when it
 * runs, and the reverse translator writes `statement` back as VBA.
 */
export function notTranslated(statement: string): never {
	return notSupported(`The VBA statement "${statement}"`);
}

/** A `Declare` (DLL) procedure: calling it raises error 445, as DLLs cannot be loaded here. */
export const declared =
	(name: string) =>
	(..._args: Variant[]): never =>
		notSupported(`Declare ${name}`);

/** Whether `e` is an error VBA code may trap (an `End` or a host abort is not). */
export const isTrappable = (e: unknown): boolean =>
	!isUnhandled(e) && !(toVbaError(e) instanceof VbaAbort);
