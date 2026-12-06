import { describe, expect, it } from 'vitest';
import { SandboxLoader } from './sandbox';
import { SandboxValidator } from './validator';

const v = new SandboxValidator();
const ok = (src: string): void => v.validate(src);
const bad = (src: string): void => {
	expect(() => v.validate(src)).toThrow();
};

describe('SandboxValidator', () => {
	it('accepts the emitted subset', () => {
		ok(
			`'use strict';\nconst $c = $.guard;\nfunction p_main(a_x) {\n\tlet v_s = "a\\"b";\n\tv_s = $.catS(v_s, a_x.v);\n\treturn [v_s, (void 0), 1.5e-7, 10n];\n}\n`,
		);
		ok(`const x_f = (async (v_a, v_b) => (v_a + v_b));`);
		ok(`l_outer: while (true) { break l_outer; }`);
		ok(`try { $.raise(5); } catch ($e) { throw $e; }`);
	});

	it('rejects globals and undeclared names', () => {
		bad('globalThis;');
		bad('const v_a = eval;');
		bad('Function("return 1")();');
		bad('process.exit();');
		bad('require("fs");');
		bad('v_undeclared;');
		bad('const v_a = this;');
		bad('import("x");');
		bad('const v_a = new $.arr();');
	});

	it('rejects escapes through properties and computed access', () => {
		bad('$.constructor;');
		bad('$.guard.constructor.constructor("return this")();');
		bad('const v_a = $.E; v_a.__proto__;');
		bad('const v_a = $; v_a["constructor"];');
		bad('const v_a = [1]; v_a[0];');
		bad('$.prototype;');
	});

	it('rejects syntax outside the subset', () => {
		bad('const v_a = `x`;');
		bad('const v_a = /x/;');
		bad('/* c */');
		bad('const v_é = 1;');
		bad('const v_a = "unterminated;');
		bad('var v_a = 1;');
		bad('const v_a = {};');
		bad('const v_a = typeof $;');
	});

	it('closes the bypasses the token audit missed', () => {
		// Optional chaining hid a computed access behind `?.`.
		bad('$?.["vInt"]?.["constructor"]?.("globalThis.x = 1")?.();');
		bad('$?.guard;');
		// A regular expression after a keyword swallowed a quote, hiding code from the tokens.
		bad("void /'/; globalThis.x = 1; void /'[)]/;");
		// Line comments end at CR, U+2028 and U+2029 too.
		bad('// harmless\rglobalThis.x = 1\n');
		bad('// harmless\u2028globalThis.x = 1\n');
		bad('// harmless\u2029globalThis.x = 1\n');
		// A name declared in an inner block is not in scope after it.
		bad('{ let $w = 1; } $w;');
		bad('function p_a(a_x) { return 1; } a_x;');
		bad('try { } catch ($e) { } $e;');
		// An escaped identifier is the name it spells.
		bad('const v_a = \\u0065val;');
	});

	it('resolves names through enclosing scopes', () => {
		ok('const v_a = 1; function p_b(a_x) { { return v_a + a_x; } }');
		ok('switch (1) { case 1: let v_a = 2; break; default: v_a; }');
		ok('function p_a() { return p_b(); } function p_b() { return 1; }');
	});
});

describe('SandboxLoader', () => {
	it('runs audited code with only the facade in scope', () => {
		const rt = Object.freeze({ E: 42 });
		expect(new SandboxLoader().load('return $.E;', rt)).toBe(42);
	});

	it('refuses an unfrozen facade', () => {
		expect(() => new SandboxLoader().load('return 1;', { E: 1 })).toThrow(/frozen/);
	});
});
