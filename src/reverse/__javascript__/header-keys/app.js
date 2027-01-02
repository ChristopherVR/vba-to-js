// Records whose keys come from the data: the first line of a table names them.
const lines = ['id;name;score', '1;Ann;9.5', '2;Bob;', '3;"C;D";7'];

function split(line) {
  const out = [];
  let current = '', quoted = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (c === ';' && !quoted) {
      out.push(current);
      current = '';
    } else current += c;
  }
  out.push(current);
  return out;
}

const valueOf = (text) => (text === '' ? null : isNaN(text) ? text : +text);

exports.main = function () {
  const [head, ...rows] = lines.map(split);
  const records = rows.map((r) => r.reduce((o, v, i) => ({ ...o, [head[i]]: valueOf(v) }), {}));
  console.log(JSON.stringify(records));
  const known = records.filter((r) => r.score !== null);
  console.log((known.reduce((s, r) => s + r.score, 0) / known.length).toFixed(2));
  console.log(records.find((r) => r.score === null)?.name, records.find((r) => r.id === 9)?.name);

  const filled = rows.map((r) => {
    const o = {};
    r.forEach((v, i) => { o[head[i]] = v; });
    return o;
  });
  console.log(filled.map((r) => r.name + '=' + (r.score || '-')).join(' '));
};
