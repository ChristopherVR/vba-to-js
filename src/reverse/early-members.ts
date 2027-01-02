// `items = Me.attrs` and then `Dim attrs` in one procedure: Excel reads a member of the module that
// is being compiled as a use of the name, and refuses to compile the declaration after it. VBA runs
// no declaration, so it goes to the top of the procedure.
import type { ReversedModule } from './options';

const SCOPE = '(?:(?:Public|Private|Friend|Global|Static)\\s+)*';
const PROCEDURE = new RegExp(
	`^${SCOPE}(?:Sub|Function|Property\\s+(?:Get|Let|Set))\\s+(\\w+)`,
	'i',
);
const FIELD = /^(?:Public|Private|Global|Dim)\s+(?:WithEvents\s+|Const\s+)?(\w+)/i;
const END = /^End\s+(?:Sub|Function|Property)\b/i;
/** A line that declares one variable and does nothing else. */
const LOCAL = /^\s*(?:Dim|Static)\s+(\w+)[^:,']*$/i;

interface Body {
	/** The line after the head of the procedure. */
	readonly from: number;
	readonly to: number;
}

/** The procedures of a module, and the names of what it has, in lower case. */
function partsOf(lines: readonly string[]): { bodies: Body[]; members: Set<string> } {
	const bodies: Body[] = [];
	const members = new Set<string>();
	let from = -1;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] as string;
		if (from >= 0) {
			if (END.test(line)) {
				bodies.push({ from, to: i });
				from = -1;
			}
			continue;
		}
		const procedure = PROCEDURE.exec(line);
		const name = (procedure ?? FIELD.exec(line))?.[1];
		if (name) members.add(name.toLowerCase());
		if (!procedure) continue;
		while (/\s_\s*$/.test(lines[i] ?? '')) i++;
		from = i + 1;
	}
	return { bodies, members };
}

/** The code of a module with such declarations first. */
export function declaredFirst(code: string): string {
	const newline = code.includes('\r\n') ? '\r\n' : '\n';
	const lines = code.split(newline);
	const { bodies, members } = partsOf(lines);
	let isMoved = false;
	for (const { from, to } of bodies) {
		const body = lines.slice(from, to);
		const early = new Set<string>();
		const first: string[] = [];
		const rest = body.filter((line) => {
			const name = LOCAL.exec(line)?.[1]?.toLowerCase();
			if (name && members.has(name) && early.has(name)) {
				first.push(line.trim());
				return false;
			}
			for (const [, used = ''] of line.matchAll(/\.(\w+)/g)) early.add(used.toLowerCase());
			return true;
		});
		if (!first.length) continue;
		isMoved = true;
		// (Behind the comments about the procedure.)
		const at = rest.findIndex((line) => !/^\s*(?:'.*)?$/.test(line));
		const indent = /^\s*/.exec(rest[at] ?? '')?.[0] ?? '';
		rest.splice(Math.max(at, 0), 0, ...first.map((line) => indent + line));
		lines.splice(from, to - from, ...rest);
	}
	return isMoved ? lines.join(newline) : code;
}

export function membersLast(modules: ReversedModule[]): void {
	modules.forEach((m, i) => {
		const code = declaredFirst(m.code);
		if (code !== m.code) modules[i] = { ...m, code };
	});
}
