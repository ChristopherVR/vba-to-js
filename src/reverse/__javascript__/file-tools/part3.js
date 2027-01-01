const fs = require('fs');
const path = require('path');
class Store {
	constructor(file) {
		this.file = file;
		this.data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
	}
	set(k, v) {
		this.data[k] = v;
		this.save();
		return this;
	}
	save() {
		fs.writeFileSync(this.file, JSON.stringify(this.data));
	}
}
exports.show = function () {
	const f = path.join(require('os').tmpdir(), 'vbatojs_oa.json');
	new Store(f).set('a', 1).set('b', [1, { c: null }]);
	const s = new Store(f);
	console.log(s.data, fs.statSync(f).size);
	fs.unlinkSync(f);
};
