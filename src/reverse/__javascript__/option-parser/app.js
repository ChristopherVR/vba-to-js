'use strict';
// A command line parser in the style of popular ones: options, commands, help text, coercion.
class Option {
	constructor(flags, text, fallback) {
		this.flags = flags;
		this.text = text || '';
		const m = flags.split(/[ ,|]+/);
		this.short = m.find((f) => /^-[^-]$/.test(f));
		this.long = m.find((f) => f.startsWith('--'));
		this.required = flags.includes('<');
		this.optional = flags.includes('[');
		this.many = /\.\.\.[>\]]$/.test(flags);
		this.negate = !!this.long && this.long.startsWith('--no-');
		this.fallback = this.negate && fallback === undefined ? true : fallback;
	}
	get key() {
		return this.long.replace(/^--(no-)?/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
	}
	is(arg) {
		return this.short === arg || this.long === arg;
	}
}
class Command {
	constructor(name) {
		this._name = name;
		this.commands = [];
		this.options = [];
		this._args = [];
		this._text = '';
		this.parent = null;
		this.out = console.log;
	}
	description(t) {
		this._text = t;
		return this;
	}
	option(flags, text, fn, fallback) {
		if (typeof fn !== 'function') {
			fallback = fn;
			fn = null;
		}
		const o = new Option(flags, text, fallback);
		o.parse = fn;
		this.options.push(o);
		return this;
	}
	argument(name, text, fallback) {
		this._args.push({
			name: name.replace(/[<>\[\].]/g, ''),
			required: name[0] === '<',
			many: name.includes('...'),
			text,
			fallback,
		});
		return this;
	}
	command(spec, text) {
		const [name, ...args] = spec.split(' ');
		const c = new Command(name);
		c.parent = this;
		c.out = this.out;
		args.forEach((a) => c.argument(a));
		if (text) c.description(text);
		this.commands.push(c);
		return c;
	}
	action(fn) {
		this._action = fn;
		return this;
	}
	path() {
		return this.parent ? `${this.parent.path()} ${this._name}` : this._name;
	}
	fail(msg) {
		const e = new Error(`error: ${msg}`);
		e.code = 'USAGE';
		e.command = this._name;
		throw e;
	}
	help() {
		const rows = (title, list) => {
			if (!list.length) return [];
			const w = Math.max(...list.map(([a]) => a.length));
			return ['', `${title}:`, ...list.map(([a, b]) => `  ${a.padEnd(w + 2)}${b}`.trimEnd())];
		};
		return [
			`Usage: ${this.path()}${this.options.length ? ' [options]' : ''}${this.commands.length ? ' [command]' : ''}${this._args.map((a) => (a.required ? ` <${a.name}${a.many ? '...' : ''}>` : ` [${a.name}${a.many ? '...' : ''}]`)).join('')}`,
			...(this._text ? ['', this._text] : []),
			...rows(
				'Arguments',
				this._args.filter((a) => a.text).map((a) => [a.name, a.text]),
			),
			...rows(
				'Options',
				this.options.map((o) => [
					o.flags,
					o.text +
						(o.fallback !== undefined && !o.negate
							? ` (default: ${JSON.stringify(o.fallback)})`
							: ''),
				]),
			),
			...rows(
				'Commands',
				this.commands.map((c) => [
					c._name + c._args.map((a) => (a.required ? ` <${a.name}>` : ` [${a.name}]`)).join(''),
					c._text,
				]),
			),
		].join('\n');
	}
	parse(argv, above = {}) {
		const opts = { ...above },
			rest = [];
		for (const o of this.options) if (o.fallback !== undefined) opts[o.key] = o.fallback;
		for (let i = 0; i < argv.length; i++) {
			let arg = argv[i];
			if (arg === '--') {
				rest.push(...argv.slice(i + 1));
				break;
			}
			if (arg === '--help' || arg === '-h') return this.out(this.help());
			if (!arg.startsWith('-') || arg === '-') {
				const sub = rest.length ? null : this.commands.find((c) => c._name === arg);
				if (sub) return sub.parse(argv.slice(i + 1), opts);
				rest.push(arg);
				continue;
			}
			let given;
			const eq = arg.indexOf('=');
			if (arg.startsWith('--') && eq > 0) [arg, given] = [arg.slice(0, eq), arg.slice(eq + 1)];
			else if (/^-[^-]./.test(arg)) {
				const o = this.options.find((x) => x.short === arg.slice(0, 2));
				if (o && (o.required || o.optional)) given = arg.slice(2);
				else argv = [...argv.slice(0, i + 1), '-' + arg.slice(2), ...argv.slice(i + 1)];
				arg = arg.slice(0, 2);
			}
			const o = this.options.find((x) => x.is(arg));
			if (!o) {
				const near = this.options
					.map((x) => x.long)
					.find((l) => l && l.startsWith(arg.slice(0, 4)));
				this.fail(`unknown option '${arg}'${near ? ` (did you mean ${near}?)` : ''}`);
			}
			let value = !o.negate;
			if (o.required || o.optional) {
				if (given === undefined && argv[i + 1] !== undefined && !argv[i + 1].startsWith('-'))
					given = argv[++i];
				if (given === undefined && o.required) this.fail(`option '${o.flags}' argument missing`);
				if (given !== undefined) value = o.parse ? o.parse(given, opts[o.key]) : given;
			}
			if (o.many)
				opts[o.key] =
					Array.isArray(opts[o.key]) && opts[o.key] !== o.fallback
						? opts[o.key].concat(value)
						: [value];
			else opts[o.key] = value;
		}
		const args = this._args.map((a, i) => {
			if (a.many) {
				const all = rest.slice(i);
				if (a.required && !all.length) this.fail(`missing required argument '${a.name}'`);
				return all;
			}
			if (rest[i] === undefined && a.required) this.fail(`missing required argument '${a.name}'`);
			return rest[i] ?? a.fallback;
		});
		if (!this._args.some((a) => a.many) && rest.length > this._args.length)
			this.fail(`too many arguments. Expected ${this._args.length} but got ${rest.length}`);
		if (this._action) return this._action(...args, opts, this);
		return this.out(this.help());
	}
}
exports.main = function () {
	const p = new Command('tool')
		.description('Does things')
		.option('-v, --verbose', 'say more')
		.option('-l, --log-level <level>', 'how much', 'info')
		.option('--no-color', 'plain text');
	p.command('add <name> [times]', 'adds')
		.option('-t, --tag <tags...>', 'tags')
		.option('-n, --num <n>', 'number', (v, old) => (old || 0) + parseInt(v, 10))
		.action((name, times, o) => console.log('add', name, times, o));
	p.command('rm <files...>')
		.option('-f, --force [how]', 'force')
		.action((files, o, cmd) => console.log('rm', files, o, cmd.path()));
	for (const line of [
		'add x 3 -t a -t b --num=4 -n5',
		'-v --no-color rm a b -f',
		'rm a --force hard -- -z',
		'--log-level',
		'add',
		'add a b c',
		'--verbos',
		'-vl debug add q',
		'-h',
		'rm --help',
	]) {
		try {
			p.parse(line.split(' '));
		} catch (e) {
			if (e.code !== 'USAGE') throw e;
			console.log(`[${e.command}] ${e.message}`);
		}
	}
};
