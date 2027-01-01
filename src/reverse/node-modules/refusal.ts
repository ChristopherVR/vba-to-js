// What is said of a module that a program asks for and VBA has nothing for.
import { ASSERT } from './assert';
import { FILE_PROMISES, FILES } from './files';
import { PATH } from './path';
import { OS, PROCESS } from './system';
import { UTIL } from './util';
import { namesNode } from './asking';

/** The modules of Node that are functions, which the program gets as files of its own. */
export const MODULES = [PATH, ASSERT, UTIL, FILE_PROMISES, FILES, OS, PROCESS] as const;

/** `env` and `stdout.write` of `process`, which are parts with other names. */
const SAID: Readonly<Record<string, string>> = { variable: 'env', print: 'stdout.write' };

/** Why an import of `path`, which no file of the program has, is refused. */
export function refusedModule(path: string): string {
	const known = MODULES.find(
		({ node, also }) => namesNode(node)(path) || (!!also && namesNode(also)(path)),
	);
	if (!known)
		return `The module '${path}' is not of the program, and VBA has no packages: add its source to the program, or use what VBA has for it`;
	const names = Object.entries(known.parts).flatMap(([name, [, text]]) =>
		text.startsWith('export') ? [SAID[name] ?? name] : [],
	);
	return `Of Node's '${known.node}' these have a VBA form: ${names.join(', ')}. The program uses something else of it`;
}
