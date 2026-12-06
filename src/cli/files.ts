// Reading and writing the CLI's files. VBA editor exports are in the Windows ANSI code page, so a
// file that is not valid UTF-8 is read as Latin-1, and VBA is written as Latin-1 when every
// character fits (UTF-8 otherwise, which the VBA editor imports as mojibake: a warning says so).
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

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

/** A text file, as UTF-8 when it is valid UTF-8 and as Latin-1 otherwise. */
export function readText(path: string): string {
	const bytes = readFileSync(path);
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
	} catch {
		return bytes.toString('latin1');
	}
}

/** Writes `text` into `dir/name`, as Latin-1 when asked and every character fits. */
export function writeText(dir: string, name: string, text: string, ansi: boolean): boolean {
	mkdirSync(dir, { recursive: true });
	const fits = ansi && [...text].every((c) => c.charCodeAt(0) < 256);
	writeFileSync(join(dir, name), text, fits ? 'latin1' : 'utf8');
	return !ansi || fits;
}

/** The module name of a VBA file: its `Attribute VB_Name`, else the file name. */
export function vbaModuleName(path: string, source: string): string {
	const attribute = /^Attribute\s+VB_Name\s*=\s*"([^"]+)"/im.exec(source);
	return attribute?.[1] ?? basename(path, extname(path));
}
