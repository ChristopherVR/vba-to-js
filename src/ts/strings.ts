// String and template literal text, escaped so nothing in it can end the literal or the line.

/** A string literal with single quotes. */
export function quote(value: string): string {
	let out = "'";
	for (const ch of value) {
		const code = ch.codePointAt(0) as number;
		if (ch === "'" || ch === '\\') out += `\\${ch}`;
		else if (ch === '\n') out += '\\n';
		else if (ch === '\r') out += '\\r';
		else if (ch === '\t') out += '\\t';
		else if (code < 0x20 || code === 0x2028 || code === 0x2029 || (code >= 0x7f && code < 0xa0))
			out += `\\u${code.toString(16).padStart(4, '0')}`;
		else out += ch;
	}
	return `${out}'`;
}

/** The text of a template literal part, escaped. */
export function templateText(text: string): string {
	let out = '';
	for (const ch of text) {
		const code = ch.codePointAt(0) as number;
		if (ch === '`' || ch === '\\' || ch === '$') out += `\\${ch}`;
		else if (ch === '\n') out += '\\n';
		else if (ch === '\r') out += '\\r';
		else if (ch === '\t') out += '\\t';
		else if (code < 0x20 || code === 0x2028 || code === 0x2029)
			out += `\\u${code.toString(16).padStart(4, '0')}`;
		else out += ch;
	}
	return out;
}
