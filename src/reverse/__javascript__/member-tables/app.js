// Methods that a table gives a class, where the name of each is worked out in the loop.
var Vec = function (x, y) {
	this.x = x;
	this.y = y;
};
['add:+', 'sub:-', 'mul:*'].forEach(function (entry) {
	var parts = entry.split(':');
	Vec.prototype[parts[0]] = function (o) {
		var f = function (a, b) {
			return parts[1] === '+' ? a + b : parts[1] === '-' ? a - b : a * b;
		};
		return new Vec(f(this.x, o.x), f(this.y, o.y));
	};
});
Vec.prototype.toString = function () {
	return '(' + this.x + ', ' + this.y + ')';
};

function Routes() {
	this.list = [];
}
var verbs = { get: 'GET', remove: 'DELETE' };
Object.keys(verbs).forEach(function (key) {
	var verb = verbs[key];
	var name = key + 'Path';
	Routes.prototype[name] = function (path) {
		this.list.push(verb + ' ' + path);
		return this;
	};
});

function Markup(text) {
	this.text = text;
}
[
	['b', 'bold'],
	['i', 'italic'],
].forEach(function (tag, i) {
	Markup.prototype[tag[1]] = function () {
		return new Markup('<' + tag[0] + '>' + this.text + '</' + tag[0] + '>' + i);
	};
});

exports.main = function () {
	console.log(String(new Vec(1, 2).add(new Vec(3, 4)).mul(new Vec(2, 2)).sub(new Vec(1, 1))));
	console.log(new Routes().getPath('/a').removePath('/b').list.join(', '));
	console.log(new Markup('x').bold().italic().text);
};
