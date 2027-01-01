'use strict';
function Queue(opts) {
	if (!(this instanceof Queue)) return new Queue(opts);
	opts = opts || {};
	this.size = opts.size || 2;
	this.waiting = [];
	this.active = 0;
	this.done = [];
}
Queue.prototype.push = function push(name, job) {
	this.waiting.push({ name: name, job: job });
	this._next();
	return this;
};
Queue.prototype._next = function () {
	while (this.active < this.size && this.waiting.length) {
		var task = this.waiting.shift(),
			self = this;
		this.active++;
		(function (t) {
			try {
				self.done.push(t.name + '=' + t.job(t.name));
			} catch (e) {
				self.done.push(t.name + '!' + e.message);
			} finally {
				self.active--;
			}
		})(task);
	}
};
Object.defineProperty(Queue.prototype, 'length', {
	get: function () {
		return this.waiting.length;
	},
});
module.exports = Queue;
module.exports.version = '1.2';
