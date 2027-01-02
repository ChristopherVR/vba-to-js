// Properties that a constructor defines on the object it makes, read and written through functions.
function Account(owner) {
  var balance = 0, history = [];
  this.owner = owner;
  this.deposit = function (n) {
    if (n <= 0) throw new Error('Invalid amount: ' + n);
    balance += n;
    history.push('+' + n);
    return this;
  };
  this.withdraw = function (n) {
    if (n > balance) {
      var e = new Error('Short by ' + (n - balance));
      e.code = 'SHORT';
      throw e;
    }
    balance -= n;
    history.push('-' + n);
    return this;
  };
  Object.defineProperty(this, 'balance', { get: function () { return balance; } });
  Object.defineProperty(this, 'statement', { get: function () { return history.join(' '); } });
}

function Temperature(celsius) {
  this.celsius = celsius;
  Object.defineProperty(this, 'fahrenheit', {
    get: function () { return (this.celsius * 9) / 5 + 32; },
    set: function (value) { this.celsius = ((value - 32) * 5) / 9; },
  });
}

class Ticket {
  constructor(number) {
    let uses = 0;
    Object.defineProperties(this, {
      number: { value: number, enumerable: true },
      next: { get: () => ++uses },
    });
  }
}

exports.main = function () {
  const account = new Account('Al').deposit(50).withdraw(20);
  try {
    account.withdraw(100);
  } catch (e) {
    console.log(e.code, e.message);
  }
  console.log(account.owner, account.balance, account.statement);

  const t = new Temperature(100);
  console.log(t.fahrenheit);
  t.fahrenheit = 50;
  console.log(t.celsius, t.fahrenheit);

  const ticket = new Ticket(7);
  console.log(ticket.number, ticket.next, ticket.next, new Ticket(8).next);
};
