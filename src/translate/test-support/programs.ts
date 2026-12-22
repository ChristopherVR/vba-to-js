// Whole programs whose output is known (`__parity__/programs.txt`): each is its modules
// (`--- Name kind`) and what `Main` prints, with `error n` last when it stops on an error.
import { readFileSync } from 'node:fs';
import type { VbaModuleInput } from '../../front/project';

export interface Program {
	readonly name: string;
	readonly modules: VbaModuleInput[];
	readonly prints: string;
}

export function parsePrograms(text: string): Program[] {
	return text
		.split(/^=== /m)
		.slice(1)
		.map((block) => {
			const [name = '', ...parts] = block.split(/\n--- /);
			const modules: VbaModuleInput[] = [];
			let prints = '';
			for (const part of parts) {
				const end = part.indexOf('\n');
				const [title = '', kind] = part.slice(0, end).split(' ');
				if (kind === undefined) prints = part.slice(end + 1).replace(/\n$/, '');
				else modules.push({ name: title, kind: kind as 'standard', source: part.slice(end + 1) });
			}
			return { name, modules, prints };
		});
}

export const PROGRAMS = parsePrograms(
	readFileSync(new URL('../__parity__/programs.txt', import.meta.url), 'utf8').replace(/\r/g, ''),
);

/** What a program printed, with the error it stopped on as `__parity__` writes it. */
export const outcome = (printed: readonly string[], error: unknown): string =>
	[...printed, ...(error ? [`error ${(error as { number?: number }).number}`] : [])].join('\n');
