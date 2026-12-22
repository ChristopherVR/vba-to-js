// How a `Declare`d procedure finds the host's function for it (`VbaPlatform.declares`): by library
// and entry point, `kernel32!GetTickCount`, whatever the case, the path or the `.dll`.
const keyOf = (lib: string, entry: string): string => {
	const file = lib.split(/[\\/]/).at(-1) ?? lib;
	return `${file.replace(/\.dll$/i, '')}!${entry}`.toLowerCase();
};

export function findDeclare<T>(
	table: Readonly<Record<string, T>> | undefined,
	lib: string,
	entry: string,
): T | undefined {
	const key = keyOf(lib, entry);
	for (const [name, f] of Object.entries(table ?? {})) {
		const at = name.lastIndexOf('!');
		if (at > 0 && keyOf(name.slice(0, at), name.slice(at + 1)) === key) return f;
	}
	return undefined;
}
