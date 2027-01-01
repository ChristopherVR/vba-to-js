// A small template engine and router.
'use strict';
const path = require('./paths');
const Router = require('./router');
function render(tpl, data) {
	return tpl.replace(/\{\{(\w+)\}\}/g, function (m, key) {
		return data[key] === undefined ? '' : data[key];
	});
}
function Site() {
	this.router = new Router();
	this.log = [];
	var self = this;
	this.router.get('/', function (req) {
		self.log.push('home');
		return 'Home of ' + req.user;
	});
	this.router.get('/item/:id', function (req) {
		return render('Item {{id}} for {{user}} {{zz}}', { id: req.params.id, user: req.user });
	});
}
Site.prototype.handle = function (url, user) {
	var res = this.router.match(url);
	if (!res) return '404 ' + url;
	return res.handler({ params: res.params, user: user || 'guest' });
};
exports.main = function () {
	var site = new Site();
	['/', '/item/42', '/nope'].forEach(function (u, i) {
		console.log(site.handle(u, i ? 'bob' : undefined));
	});
	console.log(
		site.log.length,
		path.join('a', '/b/', 'c.txt'),
		path.ext('x.tar.gz'),
		path.ext('none'),
	);
};
