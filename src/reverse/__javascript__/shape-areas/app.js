const shapes = require('./lib/shapes');
const {
	PI2,
	helpers: { round },
} = require('./lib/maths');
const area = require('./lib/maths').area;
exports.main = () => {
	const all = [new shapes.Circle(2), new shapes.Square(3)];
	for (const s of all) console.log(s.name, round(s.area(), 2));
	console.log(area(2, 3), round(PI2, 3), shapes.count());
	console.log(require('./lib/maths').area(4, 5));
};
