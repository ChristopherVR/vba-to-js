import { describe, expect, it } from 'vitest';
import {
	arrow,
	assign,
	bin,
	call,
	constStmt,
	exprStmt,
	functionStmt,
	ifStmt,
	internal,
	letStmt,
	lit,
	prop,
	returnStmt,
	rt,
	rtCall,
	whileStmt,
} from '../ir/build';
import type { JsId } from '../ir/nodes';
import { SandboxValidator } from '../load/validator';
import { NameMangler } from '../lower/names';
import { JsEmitter } from './emitter';
import { literal } from './expr';

const LS = String.fromCharCode(0x2028);
const BS = String.fromCharCode(92);
const id = (name: string): JsId => ({ k: 'id', name });

describe('JsEmitter', () => {
	it('prints a function the validator accepts', () => {
		const names = new NameMangler();
		const fn = names.mint('proc', 'Main', 'Module1');
		const i = names.mint('local', 'i');
		const src = new JsEmitter().emitProgram(
			{
				body: [
					constStmt(internal('$c'), rt('guard')),
					functionStmt({
						id: fn,
						params: [],
						rest: null,
						async: false,
						body: [
							letStmt(i, lit(0)),
							whileStmt(bin('<', i, lit(10)), [
								exprStmt(assign(i, rtCall('ckLng', bin('+', i, lit(1))))),
							]),
							ifStmt(
								bin('===', i, lit(10)),
								[returnStmt(prop(rtCall('vLng', i), 'v'))],
								[returnStmt(lit(-1))],
							),
						],
					}),
					constStmt(names.mint('temp', 'f'), arrow([id('v_x')], bin('+', id('v_x'), lit(1)))),
				],
			},
			['Module1.Main', '*/ stays a comment'],
		);
		expect(src).toContain('function p_module1_main() {');
		expect(src).toContain('return (-1);');
		new SandboxValidator().validate(src);
		const result = new Function('$', `${src}\nreturn p_module1_main();`)(
			Object.freeze({ guard: {}, ckLng: (x: number) => x, vLng: (v: number) => ({ vt: 3, v }) }),
		);
		expect(result).toBe(10);
	});

	it('refuses identifiers, members and properties outside the policy', () => {
		const e = new JsEmitter();
		expect(() => e.emitProgram({ body: [exprStmt(id('globalThis'))] })).toThrow(/identifier/);
		expect(() => e.emitProgram({ body: [exprStmt(rt('constructor'))] })).toThrow(/runtime member/);
		expect(() => e.emitProgram({ body: [exprStmt(prop(rt('E'), '__proto__'))] })).toThrow(
			/property/,
		);
		expect(() => e.emitProgram({ body: [exprStmt(call(id('v_eval')))] })).not.toThrow();
	});

	it('prints literals exactly', () => {
		expect(literal(`a"${LS}`)).toBe(`"a${BS}"${BS}u2028"`);
		expect(literal(-0)).toBe('(-0)');
		expect(literal(12n)).toBe('12n');
		expect(literal(undefined)).toBe('void 0');
		expect(literal(Number.POSITIVE_INFINITY)).toBe('(1/0)');
	});
});
