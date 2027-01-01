const fs = require('fs');
const log = (f, m) => fs.appendFileSync(f, `[${m.level || 'info'}] ${m.text}\n`);
exports.show = function () {
	const f = require('path').resolve(require('os').tmpdir(), 'vbatojs_oc.log');
	log(f, { text: 'a' });
	log(f, { level: 'warn', text: 'b' });
	const lines = fs.readFileSync(f).toString().trim().split('\n');
	console.log(lines, lines.filter((l) => /^\[warn\]/.test(l)).length);
	fs.unlinkSync(f);
};
