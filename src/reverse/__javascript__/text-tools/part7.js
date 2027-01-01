const parse = (s) => {
	let i = 0;
	const ws = () => {
		while (/\s/.test(s[i] || '')) i++;
	};
	const val = () => {
		ws();
		const c = s[i];
		if (c === '{') {
			i++;
			const o = {};
			ws();
			while (s[i] !== '}') {
				ws();
				const k = str();
				ws();
				i++;
				o[k] = val();
				ws();
				if (s[i] === ',') i++;
			}
			i++;
			return o;
		}
		if (c === '[') {
			i++;
			const a = [];
			ws();
			while (s[i] !== ']') {
				a.push(val());
				ws();
				if (s[i] === ',') i++;
				ws();
			}
			i++;
			return a;
		}
		if (c === '"') return str();
		const m = /^(?:true|false|null|-?\d+(?:\.\d+)?)/.exec(s.slice(i));
		i += m[0].length;
		return (
			{ true: true, false: false, null: null }[m[0]] ?? (m[0] === 'null' ? null : Number(m[0]))
		);
	};
	const str = () => {
		let r = '';
		i++;
		while (s[i] !== '"') {
			if (s[i] === '\\') i++;
			r += s[i++];
		}
		i++;
		return r;
	};
	return val();
};
exports.show = function () {
	console.log(parse('{"a": [1, 2.5, {"b": null}], "c": "x\\"y"}'));
};
