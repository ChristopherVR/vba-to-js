'use strict';
const KEYWORDS = new Set(['select', 'from', 'where', 'order', 'by', 'and', 'or', 'limit', 'desc']);
class Token {
	constructor(type, value, at) {
		Object.assign(this, { type, value, at });
	}
	toString() {
		return `${this.type}:${this.value}`;
	}
}
function tokenize(sql) {
	const re = /\s*(?:(\d+(?:\.\d+)?)|('(?:[^']|'')*')|([A-Za-z_]\w*)|(<=|>=|<>|[=<>*,()]))/y;
	const out = [];
	let m;
	while (re.lastIndex < sql.length && (m = re.exec(sql))) {
		const [, num, str, word, op] = m;
		if (num !== undefined) out.push(new Token('num', Number(num), m.index));
		else if (str) out.push(new Token('str', str.slice(1, -1).replace(/''/g, "'"), m.index));
		else if (word) {
			const w = word.toLowerCase();
			out.push(KEYWORDS.has(w) ? new Token('kw', w, m.index) : new Token('id', word, m.index));
		} else out.push(new Token('op', op, m.index));
		if (re.lastIndex >= sql.length) break;
	}
	return out;
}
module.exports = { tokenize, Token };
