// Node's `fs`: text files, which are UTF-8, and folders. `fs/promises` has the same functions, whose
// work is done when they are called. A call of `$name(...)` is one of the support module's `name`.
import type { FunctionModule, Part } from './functions';

const SYNC: Readonly<Record<string, Part>> = {
	FileError: [
		[],
		`class FileError extends Error {
	constructor(readonly code: string, text: string, readonly syscall: string, readonly path: string, readonly errno: number) {
		super(code + ': ' + text + ', ' + syscall + " '" + path + "'");
	}
}`,
	],
	need: [
		['FileError'],
		`function need(path: string, call: string): void {
	if ($PathKind(path) === '') throw new FileError('ENOENT', 'no such file or directory', call, path, -4058);
}`,
	],
	home: [
		['FileError'],
		String.raw`function home(path: string, call: string): void {
	const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
	if (at > 0 && !path.slice(0, at).endsWith(':') && $PathKind(path.slice(0, at)) !== 'folder')
		throw new FileError('ENOENT', 'no such file or directory', call, path, -4058);
}`,
	],
	plain: [
		['FileError'],
		`function plain(path: string, call: string): void {
	if ($PathKind(path) === 'folder') throw new FileError('EISDIR', 'illegal operation on a directory', call, path, -4068);
}`,
	],
	existsSync: [
		[],
		`export function existsSync(path: string): boolean {
	return $PathKind(path) !== '';
}`,
	],
	accessSync: [
		['need'],
		`export function accessSync(path: string, mode?: any): void {
	need(path, 'access');
}`,
	],
	readFileSync: [
		['need', 'plain'],
		`export function readFileSync(path: string, options?: any): string {
	need(path, 'open');
	plain(path, 'read');
	return $ReadText(path);
}`,
	],
	writeFileSync: [
		['home', 'plain'],
		`export function writeFileSync(path: string, data: any, options?: any): void {
	home(path, 'open');
	plain(path, 'open');
	$WriteText(path, String(data), false);
}`,
	],
	appendFileSync: [
		['home', 'plain'],
		`export function appendFileSync(path: string, data: any, options?: any): void {
	home(path, 'open');
	plain(path, 'open');
	$WriteText(path, String(data), true);
}`,
	],
	unlinkSync: [
		['need'],
		`export function unlinkSync(path: string): void {
	need(path, 'unlink');
	$RemovePath(path);
}`,
	],
	mkdirSync: [
		['FileError', 'home'],
		String.raw`export function mkdirSync(path: string, options?: any): void {
	if (options && options.recursive) {
		const parts = path.split(/[\\/]+/);
		let whole = '';
		for (const part of parts) {
			whole += part;
			if (part !== '' && part !== '.' && !part.endsWith(':') && $PathKind(whole) === '') $MakeFolder(whole);
			whole += '\\';
		}
		return;
	}
	if ($PathKind(path) !== '') throw new FileError('EEXIST', 'file already exists', 'mkdir', path, -4075);
	home(path, 'mkdir');
	$MakeFolder(path);
}`,
	],
	readdirSync: [
		['need'],
		`export function readdirSync(path: string): string[] {
	need(path, 'scandir');
	return $FolderNames(path);
}`,
	],
	Dirent: [
		[],
		`export class Dirent {
	private readonly kind: string;
	constructor(readonly name: string, readonly parentPath: string) {
		this.kind = $PathKind(parentPath + '/' + name);
	}
	isFile(): boolean {
		return this.kind === 'file';
	}
	isDirectory(): boolean {
		return this.kind === 'folder';
	}
	isSymbolicLink(): boolean {
		return false;
	}
}`,
	],
	readdirEntriesSync: [
		['need', 'Dirent'],
		`export function readdirEntriesSync(path: string): Dirent[] {
	need(path, 'scandir');
	const names: string[] = $FolderNames(path);
	return names.map((name) => new Dirent(name, path));
}`,
	],
	readdirTreeSync: [
		['need'],
		String.raw`export function readdirTreeSync(path: string): string[] {
	need(path, 'scandir');
	const found: string[] = [];
	const folders: string[] = [''];
	for (let i = 0; i < folders.length; i++) {
		const inside: string[] = $FolderNames(path + '/' + folders[i]);
		for (const name of inside) {
			const at = folders[i] + name;
			found.push(at);
			if ($PathKind(path + '/' + at) === 'folder') folders.push(at + '\\');
		}
	}
	return found;
}`,
	],
	rmdirSync: [
		['need', 'FileError'],
		`export function rmdirSync(path: string): void {
	need(path, 'rmdir');
	const inside: string[] = $FolderNames(path);
	if (inside.length) throw new FileError('ENOTEMPTY', 'directory not empty', 'rmdir', path, -4051);
	$RemovePath(path);
}`,
	],
	rmSync: [
		['need'],
		String.raw`export function rmSync(path: string, options?: any): void {
	if (options && options.force && $PathKind(path) === '') return;
	need(path, 'rm');
	if ($PathKind(path) === 'folder' && options && options.recursive) {
		const inside: string[] = $FolderNames(path);
		for (const name of inside) rmSync(path + '\\' + name, options);
	}
	$RemovePath(path);
}`,
	],
	copyFileSync: [
		['need'],
		`export function copyFileSync(from: string, to: string): void {
	need(from, 'copyfile');
	$CopyPath(from, to);
}`,
	],
	renameSync: [
		['need'],
		`export function renameSync(from: string, to: string): void {
	need(from, 'rename');
	$RenamePath(from, to);
}`,
	],
	Stats: [
		[],
		`export class Stats {
	readonly size: number;
	constructor(private readonly kind: string, path: string) {
		this.size = kind === 'file' ? $FileSize(path) : 0;
	}
	isFile(): boolean {
		return this.kind === 'file';
	}
	isDirectory(): boolean {
		return this.kind === 'folder';
	}
}`,
	],
	statSync: [
		['need', 'Stats'],
		`export function statSync(path: string): Stats {
	need(path, 'stat');
	return new Stats($PathKind(path), path);
}`,
	],
};

/** The parameters of the functions that come in the three forms, and whether they give a value. */
const FORMS: readonly (readonly [name: string, params: string, gives: boolean])[] = [
	['readFile', 'path: string, options?: any', true],
	['writeFile', 'path: string, data: any, options?: any', false],
	['appendFile', 'path: string, data: any, options?: any', false],
	['access', 'path: string, mode?: any', false],
	['unlink', 'path: string', false],
	['mkdir', 'path: string, options?: any', false],
	['readdir', 'path: string', true],
	['readdirEntries', 'path: string', true],
	['readdirTree', 'path: string', true],
	['rmdir', 'path: string', false],
	['rm', 'path: string, options?: any', false],
	['copyFile', 'from: string, to: string', false],
	['rename', 'from: string, to: string', false],
	['stat', 'path: string', true],
];

const given = (params: string): string => params.replace(/\??: \w+/g, '');

/** `readFile(path, options, done)`: the last argument is called with the error or the value. */
const withCallback = ([name, params, gives]: (typeof FORMS)[number]): [string, Part] => {
	const names = given(params).split(', ');
	const isOpen = params.includes('?');
	const list = names.map((n) => `${n}: any`);
	const last = names.at(-1) ?? '';
	const call = `${name}Sync(${given(params)})`;
	return [
		name,
		[
			[`${name}Sync`],
			`export function ${name}(${list.join(', ')}, ${isOpen ? 'done?' : 'done'}: any): void {
	const then: any = ${isOpen ? `done === undefined ? ${last} : done` : 'done'};
	let error: any = null;
	let value: any = undefined;
	try {
		${gives ? `value = ${call}` : call};
	} catch (e) {
		error = e;
	}
	setTimeout(() => then(error, value), 0);
}`,
		],
	];
};

const withPromise = ([name, params, gives]: (typeof FORMS)[number]): [string, Part] => [
	name,
	[
		[`${name}Sync`],
		`export async function ${name}(${params}): Promise<${gives ? 'any' : 'void'}> {
	${gives ? 'return ' : ''}${name}Sync(${given(params)});
}`,
	],
];

export const FILES: FunctionModule = {
	node: 'fs',
	file: 'nodeFiles',
	parts: { ...SYNC, ...Object.fromEntries(FORMS.map(withCallback)) },
};

export const FILE_PROMISES: FunctionModule = {
	node: 'fs/promises',
	file: 'nodeFilePromises',
	parts: { ...SYNC, ...Object.fromEntries(FORMS.map(withPromise)) },
};
