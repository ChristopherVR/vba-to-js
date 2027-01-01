label: for (const a of [1]) {
	break label;
}
const t = (s, ...v) => s.raw.map((x, i) => x + (v[i] ?? '')).join('');
exports.show = function () {
	console.log(t`a${1}b${2}\n`);
	switch (true) {
		case 1 > 2:
			console.log('no');
			break;
		case 2 > 1:
			console.log('yes');
		default:
			console.log('fall');
	}
};
