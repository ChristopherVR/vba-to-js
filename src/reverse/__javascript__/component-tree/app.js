var w = require('./src/widgets');
exports.main = function () {
	var c = new w.Counter({ class: 'big' }),
		box = new w.Box({ id: 'root', title: 'T' }).append(c, new w.Box());
	var seen = [];
	c.on('change', function (now, prev) {
		seen.push(prev.n + '>' + now.n);
	});
	c.once('change', function () {
		seen.push('first ' + this.id);
	});
	c.click().click();
	console.log(box.render());
	console.log(seen);
	console.log(c.parent === box, c.listenerCount('change'), box.id, box.children.length);
};
