// A type-only declaration for the readable translator. The leading dollar is not produced
// by the VBA identifier mapper (escaped names start with two dollars).
const PREFIX = '$VbaFixedString_';

export const validFixedStringWidth = (width: number): boolean =>
	Number.isInteger(width) && width >= 1 && width <= 65_526;

export const fixedStringAlias = (width: number | string): string => `${PREFIX}${width}`;

export function fixedStringAliasWidth(name: string): number | string | undefined {
	if (!name.startsWith(PREFIX)) return undefined;
	const literal = name.slice(PREFIX.length);
	if (/^\p{L}[\p{L}\p{N}_]{0,254}$/u.test(literal)) return literal;
	if (!/^[1-9]\d{0,4}$/.test(literal)) return undefined;
	const width = Number(literal);
	return validFixedStringWidth(width) ? width : undefined;
}
