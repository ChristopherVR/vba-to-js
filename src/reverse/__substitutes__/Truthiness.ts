// Tests of text and numbers, parsed JSON changed in place, and more patterns.
export function main(): void {
	const lines = 'a=1\nb=2\n'.split('\n');
	console.log(lines.length, 'x\ny'.replace(/^/gm, '> '));
	const n: number = 3;
	let i = n;
	while (i) i--;
	const name = '';
	if (name) console.log('no');
	else console.log('empty', i);
	const cfg = JSON.parse('{"list":[1,2],"in":{"a":[{"b":1}]},"s":"txt"}');
	cfg.list.push(3);
	cfg.in.x = { y: 5 };
	console.log(cfg.list.length, cfg.in.x.y, cfg.in.a[0].b, cfg.s.length, JSON.stringify(cfg));
	for (const v of cfg.list) console.log(v);
	console.log(cfg.list.map((v: number) => v + 1).join(), Object.keys(cfg).length, 'list' in cfg);
	if (cfg.missing) console.log('missing');
	if (cfg.s && cfg.list.length > 2) console.log('ok');
	const m = /(a)|(b)/.exec('b')!;
	console.log(m[1] === undefined, m[2], m.length);
	console.log(
		'aBc'.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()),
		'x-y'.split('-').length,
	);
	console.log('1,234'.replace(/,/g, '').length, ' trim '.replace(/^\s+|\s+$/g, '') + '|');
}
