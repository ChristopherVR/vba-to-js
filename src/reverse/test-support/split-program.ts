// A program of one file as one of two: `main` in `app.ts`, and all it uses in `lib.ts`, which exports it.

/** What declares a name where a statement of a file starts, with the name or the pattern of names. */
const DECLARES =
	/^(?:export )?(?:abstract )?(?:async )?(const enum|function\*?|class|const|let|enum|interface|namespace|type) (?:([A-Za-z_$][\w$]*)|([[{][^=]*))/;

/** The statements of a file, each with the comments and decorators above it. */
function statements(source: string): string[] {
	const out: string[] = [];
	let open = false;
	// (A line inside a template begins no statement.)
	let text = false;
	for (const line of source.replace(/\r/g, '').split('\n')) {
		const above = /^(?:\/\/|@\w)/.test(line);
		if (out.length && (text || open || !/^[^\s})\]/*`]/.test(line)) && !(above && !open))
			out[out.length - 1] += `\n${line}`;
		else out.push(line);
		const bare = line
			.replace(/\\./g, '')
			.replace(/'[^']*'|([([,=:]\s*)\/(?![/*])[^/]+\/[a-z]*/g, '$1');
		if (bare.split('`').length % 2 === 0) text = !text;
		open = above;
	}
	return out;
}

const uses = (text: string, name: string): boolean =>
	new RegExp(`(?<![\\w$'.])${name.replace('$', '\\$')}(?![\\w$'])`).test(
		text.replaceAll('...', '... '),
	);

const stores = (text: string, name: string): boolean =>
	new RegExp(
		`(?<![\\w$.])${name}\\s*(?:[-+*/|&?]*=(?![=>])|\\+\\+|--)|(?:\\+\\+|--)${name}\\b`,
	).test(text);

/**
 * The files, or null for a program that cannot be one of two: it imports something, has nothing
 * besides `main`, or `main` stores into a variable, which no file can do to another's.
 */
export function splitProgram(source: string): { fileName: string; source: string }[] | null {
	const all = statements(source);
	const main = all
		.filter((s) => /^(?:\/\/.*\n)*export (?:async )?function main\b/.test(s))
		.join('\n');
	const imports: string[] = [];
	const lib: string[] = [];
	for (const s of all) {
		const code = s.replace(/^(?:(?:\/\/|@\w).*\n)+/, '');
		if (/^import /.test(code)) return null;
		if (s === main) continue;
		const [, kind, name, pattern] = DECLARES.exec(code) ?? [];
		const names = name
			? [name]
			: [...(pattern ?? '').matchAll(/([\w$]+)\s*[,}\]=]/g)].map((m) => m[1]!);
		if (names.some((n) => stores(main, n))) return null;
		const type = kind === 'interface' || kind === 'type' ? 'type ' : '';
		imports.push(...names.filter((n) => uses(main, n)).map((n) => type + n));
		lib.push(
			kind && !/^export /.test(code) ? s.slice(0, s.length - code.length) + `export ${code}` : s,
		);
	}
	if (!imports.length) return null;
	return [
		{ fileName: 'lib.ts', source: lib.join('\n') },
		{
			fileName: 'app.ts',
			source: `import { ${[...new Set(imports)].join(', ')} } from './lib.js';\n${main}\n`,
		},
	];
}

/** The same program with all of `lib.ts` imported as one: `lib.area(2)`. */
export function throughNamespace(
	files: readonly { fileName: string; source: string }[],
): { fileName: string; source: string }[] {
	const [lib, app] = files as [(typeof files)[number], (typeof files)[number]];
	const [head = '', ...rest] = app.source.split('\n');
	const names = [...head.matchAll(/([\w$]+)(?=[,\s]+(?:type |[\w$]+[,\s]|\} from))/g)]
		.map((m) => m[1] as string)
		.filter((n) => n !== 'import' && n !== 'type');
	// A name in a text or a comment is none, and neither is the key of `{ area: 2 }`.
	const parts = rest.join('\n').split(/('(?:[^'\\\n]|\\.)*'|\/\/.*)/);
	const code = parts.map((part, i) =>
		i % 2
			? part
			: names.reduce(
					(text, name) =>
						text.replace(
							new RegExp(
								`(?<![\\w$']|(?<!\\.\\.)\\.)${name}(?![\\w$'])(?!\\s*:(?!:)[^?]*[,}])`,
								'g',
							),
							`lib.${name}`,
						),
					part,
				),
	);
	return [lib, { fileName: 'app.ts', source: `import * as lib from './lib';\n${code.join('')}` }];
}
