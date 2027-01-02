// Copies of objects: a copy has the very lists of the object it was made from.
const defaults = { retries: 3, headers: { accept: 'json', vary: ['lang'] }, hooks: [], plugins: ['core'] };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function merge(base, ...rest) {
  const out = { ...base };
  for (const extra of rest)
    for (const [key, value] of Object.entries(extra ?? {}))
      out[key] =
        isObject(value) && isObject(out[key])
          ? merge(out[key], value)
          : Array.isArray(value)
            ? [...(out[key] ?? []), ...value]
            : value;
  return out;
}

const shallow = (a, b) => Object.assign({}, a, b);

exports.main = function () {
  const config = merge(defaults, { headers: { auth: 'x' }, hooks: ['a'] }, null, { retries: 0, hooks: ['b'] });
  console.log(JSON.stringify(config));
  config.hooks.length = 0;
  config.headers.vary.push('auth');
  config.plugins.push('extra');
  console.log(JSON.stringify(config));
  console.log(JSON.stringify(defaults));

  const copy = shallow(defaults, { retries: 1 });
  copy.plugins.pop();
  copy.hooks.push('late');
  console.log(copy.retries, defaults.retries, defaults.plugins.join(), defaults.hooks.join());
};
