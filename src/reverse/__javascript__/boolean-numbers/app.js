// Comparisons that count as numbers: True is 1 in JavaScript and -1 in VBA.
const order = (key, direction = 1) => (a, b) =>
  direction * ((a[key] > b[key]) - (a[key] < b[key]));
const sign = (x) => (x > 0) - (x < 0);
const clamp = (x) => x * (x > 0) * (x < 10) + 10 * (x >= 10);
const isBig = (x) => x > 1;

function isLeap(year) {
  if (year % 400 === 0) return true;
  return year % 4 === 0 && year % 100 !== 0;
}

exports.main = function () {
  const rows = [
    { name: 'pear', count: 1 },
    { name: 'apple', count: 3 },
    { name: 'plum', count: 2 },
  ];
  const names = (list) => list.map((r) => r.name).join(' ');
  console.log(names([...rows].sort(order('name'))), '|', names([...rows].sort(order('count', -1))));
  console.log([-2, 0, 5].map(sign).join(), [-1, 4, 12].map(clamp).join());
  console.log(28 + isLeap(2024), 28 - isLeap(2023), isBig(2) * 5, isBig(2) - isBig(1), isBig(3) / 2);

  let total = 10;
  total -= isBig(2);
  total *= isBig(3);
  for (const x of [0, 2, 3]) total -= x > 1;
  let flags = 0;
  for (const x of [5, 0, 7]) flags = (flags << 1) | (x > 0);
  console.log(total, flags, 1 << isBig(2), -isBig(2), ~~isBig(2), true > false, isBig(2) >= isBig(0));

  const state = { on: true, off: false };
  console.log(state.on - state.off, state.on > 0, Math.max(state.on, 0), state.on == 1, state.on === 1);
};
