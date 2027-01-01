const fs = require('fs');
const path = require('path');
const dir = path.join(require('os').tmpdir(), 'vbatojs_nx');
const show = (f) => {
	try {
		return f();
	} catch (e) {
		return e.code + ' ' + e.syscall + ' ' + e.message.split(',')[0];
	}
};
exports.show = function () {
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'a', 'x.txt'), 'h\u00e9llo \u20ac \ud83d\ude00\r\n');
	fs.writeFileSync(path.join(dir, 'b.txt'), '');
	console.log(
		fs.readdirSync(dir),
		fs.statSync(path.join(dir, 'a', 'x.txt')).size,
		fs.statSync(dir).isDirectory(),
	);
	const t = fs.readFileSync(path.join(dir, 'a', 'x.txt'), 'utf-8');
	console.log(
		t.length,
		t.charCodeAt(1),
		t.trim() === 'h\u00e9llo \u20ac \ud83d\ude00',
		JSON.stringify(fs.readFileSync(path.join(dir, 'b.txt'), 'utf8')),
	);
	console.log(
		show(() => fs.readFileSync(path.join(dir, 'no'), 'utf8')),
		show(() => fs.rmdirSync(dir)),
		show(() => fs.mkdirSync(dir)),
		show(() => fs.readFileSync(dir, 'utf8')),
	);
	fs.renameSync(path.join(dir, 'b.txt'), path.join(dir, 'c.txt'));
	fs.copyFileSync(path.join(dir, 'a', 'x.txt'), path.join(dir, 'c.txt'));
	console.log(fs.readdirSync(dir), fs.readFileSync(path.join(dir, 'c.txt'), 'utf8') === t);
	fs.rmSync(dir, { recursive: true });
	console.log(fs.existsSync(dir));
};
