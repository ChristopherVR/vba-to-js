const fs = require('node:fs');
const { join, extname } = require('node:path');
const walk = (dir) =>
	fs.readdirSync(dir).flatMap((n) => {
		const p = join(dir, n);
		return fs.statSync(p).isDirectory() ? walk(p) : [p];
	});
exports.show = function () {
	const root = join(require('os').tmpdir(), 'vbatojs_ob');
	fs.mkdirSync(join(root, 's', 't'), { recursive: true });
	for (const n of ['a.js', 's/b.txt', 's/t/c.js']) fs.writeFileSync(join(root, n), n);
	const all = walk(root);
	console.log(
		all.map((p) => p.slice(root.length).replaceAll('\\', '/')),
		all.filter((p) => extname(p) === '.js').length,
	);
	console.log(all.map((p) => fs.readFileSync(p, 'utf8')).join());
	fs.rmSync(root, { recursive: true });
};
