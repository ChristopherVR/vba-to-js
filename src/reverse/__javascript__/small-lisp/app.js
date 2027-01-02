// An interpreter of a few words: the reader takes the words off one list, which each call of it
// changes for the others, and a value is a number, a list or a function.
function Interpreter(source) {
  this.words = source.replace(/([()])/g, ' $1 ').trim().split(/\s+/);
  this.globals = {
    '+': function () {
      return [].reduce.call(arguments, function (a, b) { return a + b; }, 0);
    },
    '*': (a, b) => a * b,
    '<': (a, b) => a < b,
  };
}

Interpreter.prototype.read = function (words) {
  var word = words.shift();
  if (word === '(') {
    var list = [];
    while (words[0] !== ')') list.push(this.read(words));
    words.shift();
    return list;
  }
  return isNaN(Number(word)) ? word : Number(word);
};

Interpreter.prototype.evaluate = function (x, scope) {
  var self = this;
  if (typeof x === 'string') return x in scope ? scope[x] : this.globals[x];
  if (!Array.isArray(x)) return x;
  if (x[0] === 'if') return this.evaluate(this.evaluate(x[1], scope) ? x[2] : x[3], scope);
  if (x[0] === 'def') return (this.globals[x[1]] = this.evaluate(x[2], scope));
  if (x[0] === 'fn')
    return function () {
      var inner = Object.assign({}, scope);
      var given = arguments;
      x[1].forEach(function (name, i) { inner[name] = given[i]; });
      return self.evaluate(x[2], inner);
    };
  var f = this.evaluate(x[0], scope);
  return f.apply(null, x.slice(1).map(function (a) { return self.evaluate(a, scope); }));
};

Interpreter.prototype.run = function () {
  var result;
  while (this.words.length) result = this.evaluate(this.read(this.words), {});
  return result;
};

function depth(words) {
  var word = words.shift();
  if (word !== '(') return [1];
  var found = depth(words);
  found.push(words.shift());
  return found;
}

exports.main = function () {
  console.log(new Interpreter('(+ 1 2 (* 3 4))').run());
  console.log(new Interpreter('(def fact (fn (n) (if (< n 2) 1 (* n (fact (+ n -1)))))) (fact 5)').run());
  var words = ['(', '(', 'a', ')', ']', 'rest'];
  console.log(depth(words).join(''), words.length);
};
