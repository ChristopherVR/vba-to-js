// Reading and writing the CLI's files. VBA editor exports are in the code page of Windows, so a file
// that is not valid UTF-8 is read in that, and VBA is written in it when every character of the code
// fits (UTF-8 otherwise, which the VBA editor imports as mojibake: a warning says so).
import {
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import type { CodePage } from './code-page';

/** At most this many files are read from the folders given. */
const MAX_FILES = 10_000;

/** The files under `inputs` (files as given, folders searched) with one of `extensions`. */
export function collectFiles(inputs: readonly string[], extensions: readonly string[]): string[] {
	const found: string[] = [];
	const wanted = (name: string): boolean =>
		extensions.includes(extname(name).toLowerCase()) && !name.endsWith('.d.ts');
	const visit = (path: string, given: boolean): void => {
		if (found.length >= MAX_FILES) throw new Error(`More than ${MAX_FILES} files`);
		const stat = statSync(path);
		if (stat.isDirectory()) {
			for (const name of readdirSync(path).sort()) {
				if (name === 'node_modules' || name.startsWith('.')) continue;
				visit(join(path, name), false);
			}
		} else if (given || wanted(path)) found.push(path);
	};
	for (const input of inputs) visit(input, true);
	return found;
}

/** The files as paths below the folder that holds them all, with `/`. */
export function belowCommonFolder(paths: readonly string[]): string[] {
	const all = paths.map((p) => resolve(p).split(/[\\/]/));
	const first = all[0] ?? [];
	let common = 0;
	while (all.every((p) => common < p.length - 1 && p[common] === first[common])) common++;
	return all.map((p) => p.slice(common).join('/'));
}

/** A text file, as UTF-8 when it is valid UTF-8 and in the code page otherwise. */
export function readText(path: string, page: CodePage): string {
	const bytes = readFileSync(path);
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
	} catch {
		return page.decode(bytes);
	}
}

/** An output file name that would land outside the output folder, or on a device. */
export class UnsafePathError extends Error {
	constructor(name: string, reason = 'is not a file name inside the output folder') {
		super(`${JSON.stringify(name)} ${reason}; not written`);
		this.name = 'UnsafePathError';
	}
}

/** Windows device names, which name no file in any folder (`NUL.ts` is the null device). */
const DEVICE = /^(?:con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;

/**
 * The path `name` is written to in `dir`. Module names come from the files read (an `Attribute
 * VB_Name`, a pragma), so the name must be a plain file name that stays directly inside `dir`.
 */
export function outputPath(dir: string, name: string): string {
	const root = resolve(dir);
	const full = resolve(root, name);
	const plain = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name) && !name.includes('..');
	if (!plain || dirname(full) !== root || DEVICE.test(name.split('.')[0] ?? ''))
		throw new UnsafePathError(name);
	return full;
}

/**
 * Writes `text` into `dir/name`, in a code page when one is given and the code fits. Throws
 * {@link UnsafePathError} for a name that is not a file directly in `dir`.
 */
export function writeText(dir: string, name: string, text: string, page: CodePage | null): boolean {
	const path = outputPath(dir, name);
	mkdirSync(dir, { recursive: true });
	// A link in the output folder would send the write to a file elsewhere: refuse it, and write
	// through a fresh temporary file renamed into place, which replaces a name, never follows one.
	if (isLink(path)) throw new UnsafePathError(name, 'is a link in the output folder');
	const bytes = page?.encode(text) ?? null;
	const temporary = join(dirname(path), `.${name}.${process.pid}.tmp`);
	try {
		writeFileSync(temporary, bytes ?? text, { encoding: 'utf8', flag: 'wx' });
		renameSync(temporary, path);
	} finally {
		rmSync(temporary, { force: true });
	}
	return !page || bytes !== null;
}

/** Whether `path` is a symbolic link (or junction); false when nothing is there. */
function isLink(path: string): boolean {
	try {
		return lstatSync(path).isSymbolicLink();
	} catch {
		return false;
	}
}

/** The module name of a VBA file: its `Attribute VB_Name` (on one line), else the file name. */
export function vbaModuleName(path: string, source: string): string {
	const attribute = /^Attribute[ \t]+VB_Name[ \t]*=[ \t]*"([^"\r\n]+)"/im.exec(source);
	return attribute?.[1] ?? basename(path, extname(path));
}
