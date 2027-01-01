const Queue = require('./lib/queue');
const parse = require('./lib/args');
exports.show = function () {
	const q = Queue({ size: 1 });
	q.push('a', (n) => n.toUpperCase())
		.push('b', () => {
			throw new Error('bad');
		})
		.push('c', function () {
			return arguments.length;
		});
	console.log(q.done, q.length, Queue.version, q instanceof Queue);
	console.log(
		parse(['-v', '--out-dir=x/y', 'in.txt', '--level', '3', '--', 'z'], {
			alias: { v: 'verbose' },
			boolean: ['verbose'],
			default: { level: 1, color: 'auto' },
		}),
	);
};
