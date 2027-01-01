const fs = require('fs').promises;
const { join } = require('path');
const file = join(require('os').tmpdir(), 'vbatojs_ny.json');
async function load() {
	try {
		return JSON.parse(await fs.readFile(file, 'utf8'));
	} catch (e) {
		if (e.code !== 'ENOENT') throw e;
		return { n: 0 };
	}
}
exports.show = function () {
	return (async () => {
		const d = await load();
		d.n++;
		d.list = [1, 2];
		await fs.writeFile(file, JSON.stringify(d, null, 2));
		console.log(await load());
		await fs.unlink(file);
		console.log(await load());
	})();
};
