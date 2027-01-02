// Objects that are made from others, with members that are described.
var Shape = {
  init: function (n) { this.n = n; return this; },
  area: function () { return 0; },
  describe: function () { return this.n + ' ' + this.area().toFixed(1); },
};
var Square = Object.create(Shape);
Square.area = function () { return this.n * this.n; };
var Cube = Object.create(Square, {
  kind: { value: 'cube' },
  area: { value: function () { return 6 * Square.area.call(this); } },
});

exports.main = function () {
  var all = [Object.create(Shape).init(1), Object.create(Square).init(2), Object.create(Cube).init(3)];
  console.log(all.map(function (s) { return s.describe(); }).join(', '));
  console.log(Shape.isPrototypeOf(all[2]), all[2].kind);
};
