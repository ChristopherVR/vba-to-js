// A platform as this runtime sees it. A platform built against another copy of the VBA runtime
// throws that copy's `VbaRuntimeError`, which this runtime does not recognise and would report as
// error 51 (Internal error): a standalone module carries its own runtime, so a file system from
// `vba-to-js/node` is such a platform there. The session reaches the platform's file system,
// settings, DLL functions and the rest through this adapter, so a refusal (53 File not found, 76 Path not found, ...) keeps
// its VBA number whichever copy raised it. Everything else passes through unchanged.
import {
	VbaRuntimeError,
	type MaybePromise,
	type VbaDeclare,
	type VbaFileSystem,
	type VbaPlatform,
	type VbaSettings,
	type VbaStandardStreams,
} from 'vba-interpreter/runtime';
import { isP } from './promise';

interface ForeignError {
	readonly name: string;
	readonly number: number;
	readonly description?: unknown;
	readonly source?: unknown;
}

const isForeign = (e: unknown): e is ForeignError =>
	e instanceof Error &&
	!(e instanceof VbaRuntimeError) &&
	e.name === 'VbaRuntimeError' &&
	typeof (e as Partial<ForeignError>).number === 'number';

/** Another copy's VbaRuntimeError as this runtime's; anything else as it is. */
function adopt(e: unknown): unknown {
	if (!isForeign(e)) return e;
	const description = typeof e.description === 'string' ? e.description : undefined;
	const source = typeof e.source === 'string' ? e.source : '';
	return new VbaRuntimeError(e.number, description, source);
}

/** `f` with its failures (thrown or rejected) adopted. */
function adopted<A extends unknown[], R>(
	f: (...args: A) => MaybePromise<R>,
): (...args: A) => MaybePromise<R> {
	return (...args) => {
		try {
			const r = f(...args);
			return isP(r)
				? r.then(undefined, (e: unknown) => {
						throw adopt(e);
					})
				: r;
		} catch (e) {
			throw adopt(e);
		}
	};
}

function adoptFiles(fs: VbaFileSystem): VbaFileSystem {
	const { driveInfo, keepsSystemFlag, setAttributes, setVolumeName, specialFolders } = fs;
	return {
		get writable() {
			return fs.writable;
		},
		...(fs.drive !== undefined ? { drive: fs.drive } : {}),
		...(fs.limits !== undefined ? { limits: fs.limits } : {}),
		stat: adopted((p) => fs.stat(p)),
		read: adopted((p) => fs.read(p)),
		write: adopted((p, data) => fs.write(p, data)),
		list: adopted((p) => fs.list(p)),
		remove: adopted((p) => fs.remove(p)),
		makeDirectory: adopted((p) => fs.makeDirectory(p)),
		removeDirectory: adopted((p) => fs.removeDirectory(p)),
		rename: adopted((from, to) => fs.rename(from, to)),
		...(driveInfo ? { driveInfo: adopted(() => driveInfo.call(fs)) } : {}),
		...(setVolumeName ? { setVolumeName: adopted((n: string) => setVolumeName.call(fs, n)) } : {}),
		...(specialFolders ? { specialFolders } : {}),
		...(keepsSystemFlag !== undefined ? { keepsSystemFlag } : {}),
		...(setAttributes ? { setAttributes: adopted((p, a) => setAttributes.call(fs, p, a)) } : {}),
	};
}

function adoptStreams(s: VbaStandardStreams): VbaStandardStreams {
	const { stderr, stdin, stdout } = s;
	return {
		...(stdin ? { stdin: adopted(() => stdin.call(s)) } : {}),
		...(stdout ? { stdout: adopted((text: string) => stdout.call(s, text)) } : {}),
		...(stderr ? { stderr: adopted((text: string) => stderr.call(s, text)) } : {}),
	};
}

function adoptSettings(s: VbaSettings): VbaSettings {
	return {
		get: adopted((app, section, key) => s.get(app, section, key)),
		set: adopted((app, section, key, value) => s.set(app, section, key, value)),
		remove: adopted((app, section, key) => s.remove(app, section, key)),
		list: adopted((app, section) => s.list(app, section)),
	};
}

function adoptDeclares(table: Readonly<Record<string, VbaDeclare>>): Record<string, VbaDeclare> {
	const out = Object.create(null) as Record<string, VbaDeclare>;
	for (const [name, f] of Object.entries(table)) out[name] = adopted(f);
	return out;
}

/** The platform with everything in it that can fail adopted (undefined: the sandbox). */
export function adoptPlatform(platform: VbaPlatform | undefined): VbaPlatform | undefined {
	if (!platform) return undefined;
	const { appActivate, files, getObject, sendKeys, shell } = platform;
	return {
		name: platform.name,
		...(files ? { files: adoptFiles(files) } : {}),
		...(platform.environ ? { environ: platform.environ } : {}),
		...(platform.environList ? { environList: platform.environList } : {}),
		...(platform.settings ? { settings: adoptSettings(platform.settings) } : {}),
		...(platform.standardStreams
			? { standardStreams: adoptStreams(platform.standardStreams) }
			: {}),
		...(platform.declares ? { declares: adoptDeclares(platform.declares) } : {}),
		...(shell ? { shell: adopted((c: string, w: number) => shell.call(platform, c, w)) } : {}),
		...(sendKeys
			? { sendKeys: adopted((k: string, w: boolean) => sendKeys.call(platform, k, w)) }
			: {}),
		...(appActivate
			? { appActivate: adopted((t: string, w: boolean) => appActivate.call(platform, t, w)) }
			: {}),
		...(platform.clock ? { clock: platform.clock } : {}),
		...(platform.objects ? { objects: platform.objects } : {}),
		...(getObject
			? { getObject: adopted((p: string, c: string) => getObject.call(platform, p, c)) }
			: {}),
	};
}
