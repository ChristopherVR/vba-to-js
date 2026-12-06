// Build-time data for the home page: a tested example module (docs/examples/vba/hero.bas, run by
// the documentation tests with both executors), coloured by vba-interpreter's highlighter, the
// TypeScript the translator writes for it and the JavaScript the compiler generates for its
// function today, and what the module prints.
import { readFileSync } from 'node:fs';
import { codeToHtml } from 'shiki';
import { tokenizeForHighlight } from 'vba-interpreter/lang';
import { compileToSource } from '../../../src/compile/index';
import { translateModule } from '../../../src/translate/index';
import { vbeDark, vbeLight } from '../vbe-themes';

/** A run of one line of source and how to colour it. */
export interface HeroSegment {
	readonly kind: string;
	readonly text: string;
}

export interface HeroData {
	readonly source: string;
	readonly lines: readonly (readonly HeroSegment[])[];
	/** The translated module, as highlighted HTML (both colour schemes). */
	readonly typescript: string;
	/** The generated `Fib`, as highlighted HTML (both colour schemes). */
	readonly javascript: string;
	readonly output: readonly string[];
}

const example = (name: string) =>
	readFileSync(new URL(`../../examples/vba/${name}`, import.meta.url), 'utf8').replace(
		/\r\n/g,
		'\n',
	);

/** Splits the source into lines of coloured segments, keeping the text between tokens plain. */
function segment(source: string): HeroSegment[][] {
	const parts: HeroSegment[] = [];
	let at = 0;
	for (const token of tokenizeForHighlight(source)) {
		const { offset: start } = token.span.start;
		const { offset: end } = token.span.end;
		if (start > at) parts.push({ kind: 'plain', text: source.slice(at, start) });
		parts.push({ kind: token.kind, text: source.slice(start, end) });
		at = end;
	}
	if (at < source.length) parts.push({ kind: 'plain', text: source.slice(at) });
	const lines: HeroSegment[][] = [[]];
	for (const part of parts) {
		part.text.split('\n').forEach((piece, i) => {
			if (i > 0) lines.push([]);
			if (piece) lines.at(-1)!.push({ kind: part.kind, text: piece });
		});
	}
	while (lines.length > 1 && lines.at(-1)!.length === 0) lines.pop();
	return lines;
}

/** The generated function for `Fib`, from the program `compileToSource` returns. */
function generatedFib(source: string): string {
	const { source: js } = compileToSource({
		modules: [{ name: 'Module1', kind: 'standard', source: source.replace(/\n/g, '\r\n') }],
		lineInfo: false,
	});
	const start = js.indexOf('function p_module1_fib_function');
	if (start < 0) throw new Error('hero.data.ts: the generated program has no Fib function');
	return js.slice(start, js.indexOf('\n}', start) + 2);
}

export default {
	watch: ['../../examples/vba/hero.bas', '../../examples/vba/hero.output.txt'],
	async load(): Promise<HeroData> {
		const source = example('hero.bas');
		// The first line is the sample's title in the playground; the window shows the code.
		const code = source.replace(/^'.*\n/, '');
		const html = (text: string, lang: 'js' | 'ts') =>
			codeToHtml(text, { lang, themes: { light: vbeLight, dark: vbeDark }, defaultColor: false });
		const translated = translateModule(
			{ name: 'Module1', kind: 'standard', source: code.replace(/\n/g, '\r\n') },
			{ sourceMap: false },
		);
		if (translated.diagnostics.length > 0)
			throw new Error('hero.data.ts: the example module does not translate cleanly');
		return {
			source,
			lines: segment(code),
			typescript: await html(translated.code.replace(/\r\n/g, '\n').trimEnd(), 'ts'),
			javascript: await html(generatedFib(source), 'js'),
			output: example('hero.output.txt').replace(/\n$/, '').split('\n'),
		};
	},
};
