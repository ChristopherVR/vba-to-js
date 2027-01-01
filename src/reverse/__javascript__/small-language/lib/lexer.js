'use strict';
const RULES = [
	['num', /^\d+(?:\.\d+)?/],
	['str', /^"(?:[^"\\]|\\.)*"/],
	['id', /^[A-Za-z_]\w*/],
	['op', /^(?:==|!=|<=|>=|&&|\|\||[-+*/%<>=!(){},;])/],
];
const KEYWORDS = new Set(['let', 'if', 'else', 'while', 'fn', 'return', 'print']);
module.exports = function lex(src) {
	const out = [];
	let line = 1;
	while (src) {
		const ws = /^\s+/.exec(src);
		if (ws) {
			line += ws[0].split('\n').length - 1;
			src = src.slice(ws[0].length);
			continue;
		}
		let hit = null;
		for (const [type, re] of RULES) {
			const m = re.exec(src);
			if (m) {
				hit = { type: KEYWORDS.has(m[0]) ? 'kw' : type, text: m[0], line };
				break;
			}
		}
		if (!hit) throw new SyntaxError(`line ${line}: unexpected ${src[0]}`);
		out.push(hit);
		src = src.slice(hit.text.length);
	}
	out.push({ type: 'eof', text: '', line });
	return out;
};
