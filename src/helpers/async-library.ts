// The library functions that wait on the host, awaited: dialogs, files, settings, other programs.
// Each is the runtime's own function, over whatever the platform given to `configureHelpers` is.
import * as runtime from 'vba-interpreter/runtime';
import {
	enumerateObject,
	NULL_STR,
	toLng,
	toStr,
	VbaRuntimeError,
	VT,
	withErrorsByName,
	type MaybePromise,
	type Value,
	type VbaObject,
	type VbaSession,
} from 'vba-interpreter/runtime';
import { progId } from '../bridge/library-classes';
import { vbCallAsync } from './async-members';
import { vbSetMemberAsync, vbStoreIndexAsync } from './async-stores';
import { readValue, readValues } from './async-values';
import { CALL_TYPES } from './call-by-name';
import type { ElementCodec } from './array-store';
import { hostArgument } from './late-args';
import { argValues, libraryEntry } from './library-adapter';
import { objects, runtimeObject, RuntimeObject, splitArguments, views } from './runtime-object';
import { checkCallType } from './statements';
import { session } from './session';
import type { Integer, NullableString } from './types';
import { codec, fromValue, toValue, type Variant } from './values';

type Given = Variant;
type Runtime = Readonly<Record<string, (s: VbaSession, ...args: unknown[]) => MaybePromise<Value>>>;

/** A library function called with the session first, as every one that waits is. */
async function library(name: string, args: readonly unknown[]): Promise<Value | undefined> {
	const entry = libraryEntry(name);
	const values = argValues(entry, await readValues(...args));
	const fn = (runtime as unknown as Runtime)[entry.runtime as string];
	if (!fn) throw new Error(`vba-to-js/helpers: ${name} has no runtime export`);
	return (await fn(session(), ...values)) as Value | undefined;
}

const awaited =
	<F extends (...args: never[]) => unknown>(name: string) =>
	async (...args: Parameters<F>): Promise<ReturnType<F>> => {
		const result = await library(name, args);
		return (result === undefined ? undefined : fromValue(result)) as ReturnType<F>;
	};

export const MsgBoxAsync =
	awaited<
		(prompt: Given, buttons?: Given, title?: Given, helpFile?: Given, context?: Given) => Given
	>('MsgBox');
export const InputBoxAsync =
	awaited<(prompt: Given, title?: Given, defaultText?: Given, ...rest: Given[]) => Given>(
		'InputBox',
	);
/** `InputBoxText`: null when the dialog is cancelled. */
export async function InputBoxTextAsync(
	prompt: Given,
	title?: Given,
	defaultText?: Given,
	...rest: Given[]
): Promise<NullableString> {
	const result = await library('InputBox', [prompt, title, defaultText, ...rest]);
	return result === NULL_STR ? null : (fromValue(result as Value) as string);
}
export const ShellAsync = awaited<(path: Given, style?: Given) => Given>('Shell');
export const SendKeysAsync = awaited<(keys: Given, wait?: Given) => void>('SendKeys');
export const AppActivateAsync = awaited<(title: Given, wait?: Given) => void>('AppActivate');
export const GetSettingAsync =
	awaited<(app: Given, section: Given, key: Given, fallback?: Given) => Given>('GetSetting');
export const SaveSettingAsync =
	awaited<(app: Given, section: Given, key: Given, setting: Given) => void>('SaveSetting');
export const DeleteSettingAsync =
	awaited<(app: Given, section?: Given, key?: Given) => void>('DeleteSetting');
export const GetAllSettingsAsync = awaited<(app: Given, section: Given) => Given>('GetAllSettings');
export const DirAsync = awaited<(path?: Given, attributes?: Given) => Given>('Dir');
export const Dir$Async = awaited<(path?: Given, attributes?: Given) => string>('Dir$');
export const FileDateTimeAsync = awaited<(path: Given) => Given>('FileDateTime');
export const FileLenAsync = awaited<(path: Given) => Given>('FileLen');
export const GetAttrAsync = awaited<(path: Given) => Given>('GetAttr');
export const ChDirAsync = awaited<(path: Given) => void>('ChDir');
export const FileCopyAsync = awaited<(source: Given, destination: Given) => void>('FileCopy');
export const KillAsync = awaited<(path: Given) => void>('Kill');
export const MkDirAsync = awaited<(path: Given) => void>('MkDir');
export const RmDirAsync = awaited<(path: Given) => void>('RmDir');
export const SetAttrAsync = awaited<(path: Given, attributes: Given) => void>('SetAttr');
export const ResetAsync = awaited<() => void>('Reset');

/** `DoEvents`: lets the other work of the page or the program run, then goes on. */
export async function DoEventsAsync(): Promise<Integer> {
	type Later = (task: () => void, ms?: number) => unknown;
	const { setImmediate: soon, setTimeout: timer } = globalThis as {
		setImmediate?: Later;
		setTimeout?: Later;
	};
	// The timer comes only with the next tick of the system's, 15 ms later on Windows.
	await new Promise<void>((resolve) => (soon ?? timer ?? ((task) => task()))(resolve));
	return 0;
}

/** A scripting object whose members may answer with Promises (a FileSystemObject over Node). */
class AsyncRuntimeObject extends RuntimeObject {
	protected override result(value: Value): unknown {
		if (this.wrapResults && value.vt === 9 && value.v)
			return wrapAsyncObject(value.v, this.codec, true);
		return this.codec.fromVariant(value);
	}

	override invoke(access: 'call' | 'get', name: string, args: readonly unknown[]): unknown {
		const { positional, named } = splitArguments(args, this.codec);
		const answer = this.object[access](name, positional, named);
		return answer instanceof Promise ? answer.then((v) => this.result(v)) : this.result(answer);
	}

	override store(
		access: 'let' | 'set',
		name: string,
		args: readonly unknown[],
		value: unknown,
	): void | Promise<void> {
		const v = this.codec.toValue(value);
		const indices = args.map(this.codec.toValue);
		if (access === 'let') return this.object.let(name, indices, v);
		if (v.vt !== VT.Object) throw new VbaRuntimeError(424);
		return this.object.set(name, indices, v);
	}

	override each(): Iterable<unknown> {
		const items = enumerateObject(this.object);
		const decode = (item: Value) => this.result(item);
		if (Symbol.iterator in items)
			return (function* () {
				for (const item of items) yield decode(item);
			})();
		return (async function* () {
			for await (const item of items) yield decode(item);
		})() as unknown as Iterable<unknown>;
	}
}

function wrapAsyncObject(object: VbaObject, elements: ElementCodec, nested: boolean): object {
	const existing = views.get(object);
	if (existing) return existing;
	const bridge = new AsyncRuntimeObject(object, elements, nested);
	const proxy = new Proxy(Object.create(null) as object, {
		get: (_target, key) =>
			// An object an async function returns is asked for `then`, which no VBA object has.
			typeof key === 'string' && key !== 'then' ? bridge.invoke('get', key, []) : undefined,
		set(_target, key, value) {
			if (typeof key !== 'string') return false;
			void bridge.store('let', key, [], value);
			return true;
		},
	});
	objects.set(proxy, bridge);
	views.set(object, proxy);
	return proxy;
}

/** The scripting objects the runtime provides, and whether their members give more objects. */
const SCRIPTING: Readonly<Record<string, boolean>> = {
	'scripting.dictionary': false,
	'scripting.filesystemobject': true,
	'vbscript.regexp': true,
};

/** `CreateObject(progId)`: the runtime's scripting objects work over any file system. */
export async function CreateObjectAsync(className: Given, server?: Given): Promise<Given> {
	const name = await readValue(className);
	const made = await library('CreateObject', server === undefined ? [name] : [name, server]);
	if (!made) return undefined;
	if (made.vt !== VT.Object || !made.v) return fromValue(made);
	return scripting(toStr(toValue(name), session()), made.v);
}

/** `New ADODB.Recordset`, which waits for the host. */
export const newObjectAsync = (className: string): Promise<Given> =>
	CreateObjectAsync(progId(className));

/** `New Dictionary` of a variable, field or element declared As New, which nothing waits for. */
export function newLibraryObject(name: string): object {
	const className = progId(name);
	const made = runtime.createObject(session(), toValue(className));
	if (made.vt !== VT.Object || !made.v) throw new VbaRuntimeError(429);
	return scripting(className, made.v) as object;
}

/** What code sees of a new object: a scripting object's members answer as VBA's do. */
function scripting(className: string, object: VbaObject): Given {
	const key = className.toLowerCase();
	const nested = Object.hasOwn(SCRIPTING, key) ? SCRIPTING[key] : undefined;
	return nested === undefined || session().objectFactories.has(key)
		? fromValue({ vt: VT.Object, v: object })
		: wrapAsyncObject(object, codec, nested);
}

export async function GetObjectAsync(path?: Given, className?: Given): Promise<Given> {
	const name = await readValue(className);
	const made = await library('GetObject', name === undefined ? [path] : [path, name]);
	if (made?.vt !== VT.Object || !made.v) return made && fromValue(made);
	return scripting(name === undefined ? '' : toStr(toValue(name), session()), made.v);
}

/** `CallByName(object, procName, callType, ...args)`. */
export async function CallByNameAsync(
	object: Given,
	name: Given,
	type: Given,
	...args: Given[]
): Promise<Given> {
	const s = session();
	const target = toValue(object);
	const [member, kind] = await readValues(name, type);
	if (target.vt !== 9) throw new VbaRuntimeError(424);
	if (target.v === null) throw new VbaRuntimeError(91);
	const key = toStr(toValue(member), s);
	const access = toLng(toValue(kind), s);
	const run = (): Promise<Given> => byNameAsync(object, key, access, args);
	return await (runtimeObject(object) ? run() : withErrorsByName(run));
}

async function byNameAsync(
	object: Given,
	key: string,
	access: number,
	args: Given[],
): Promise<Given> {
	const { VB_GET, VB_LET, VB_METHOD, VB_SET } = CALL_TYPES;
	if (access === VB_METHOD || access === VB_GET) {
		const bridge = runtimeObject(object);
		if (bridge && access === VB_METHOD)
			return await bridge.invoke('call', key, args.map(hostArgument));
		if (!bridge && typeof object === 'object')
			checkCallType(object as object, key, access === VB_METHOD, args);
		return await vbCallAsync(object, key, ...args);
	}
	if (access !== VB_LET && access !== VB_SET) throw new VbaRuntimeError(5);
	const set = access === VB_SET;
	if (args.length === 0) throw new VbaRuntimeError(set ? 424 : 450);
	const values = args.map(hostArgument);
	if (set && toValue(values.at(-1)).vt !== 9) throw new VbaRuntimeError(424);
	const how = set ? 'set' : 'let';
	if (values.length > 1) await vbStoreIndexAsync(object, key, how, ...values);
	else await vbSetMemberAsync(object, key, values[0], how);
	return undefined;
}
