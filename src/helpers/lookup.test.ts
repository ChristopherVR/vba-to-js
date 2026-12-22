import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { vbCall, vbIndex, vbMember } from './statements';
import { vbSetMember } from './stores';

const refused = expect.objectContaining({ number: 438 });

describe('member lookup across realms', () => {
	// An object made in another realm, as an iframe or a `vm` context hands one over.
	const foreign = () =>
		runInNewContext(
			'({ Title: "report", Hijack() { return "hijacked"; }, Fn: Function, Ev: eval, R: Reflect })',
		) as Record<string, unknown>;

	it('never reaches the other realm prototypes', () => {
		const doc = foreign();
		for (const name of [
			'constructor',
			'__defineGetter__',
			'__lookupGetter__',
			'__proto__',
			'hasOwnProperty',
			'toString',
		]) {
			expect(() => vbMember(doc, name)).toThrow(refused);
			expect(() => vbCall(doc, name, 'Title', () => 'x')).toThrow(refused);
		}
		expect(() => vbSetMember(doc, '__proto__', [])).toThrow(refused);
		expect(doc.Title).toBe('report');
		expect(vbMember(doc, 'title')).toBe('report');
		expect(vbCall(doc, 'HIJACK')).toBe('hijacked');
	});

	it('never returns the other realm function constructors, eval or Reflect', () => {
		const doc = foreign();
		for (const name of ['Fn', 'Ev', 'R']) expect(() => vbMember(doc, name)).toThrow(refused);
		const fn = runInNewContext('(function () {})') as object;
		for (const name of ['constructor', 'call', 'bind', 'apply'])
			expect(() => vbMember(fn, name)).toThrow(refused);
		const proto = runInNewContext('Object.prototype') as object;
		expect(() => vbMember(proto, 'constructor')).toThrow(refused);
		expect(() => vbCall(proto, '__defineGetter__', 'x', () => 1)).toThrow(refused);
	});

	it('still reads a dictionary made without a prototype', () => {
		const bag = Object.assign(Object.create(null) as object, { Item: (k: string) => k + '!' });
		expect(vbIndex(bag, 'a')).toBe('a!');
	});
});

describe('member lookup on built-in prototypes', () => {
	it('refuses the iterator constructor accessor and the native class links', () => {
		const values = [1, 2].values();
		for (const name of ['constructor', 'Constructor'])
			expect(() => vbMember(values, name)).toThrow(refused);
		for (const target of [[1], new Map(), new Date(), /x/])
			expect(() => vbMember(target, 'constructor')).toThrow(refused);
		// Text is no object at all.
		expect(() => vbMember('text', 'constructor')).toThrow(expect.objectContaining({ number: 424 }));
	});
});

describe('member lookup on a project class', () => {
	class K {
		get Constructor(): number {
			return 3;
		}
		ToString(): string {
			return 'T';
		}
		Prototype(): number {
			return 4;
		}
	}

	it('finds the declared member whatever the case, before the class link', () => {
		const k = new K();
		expect(vbMember(k, 'Constructor')).toBe(3);
		expect(vbMember(k, 'constructor')).toBe(3);
		expect(vbMember(k, 'CONSTRUCTOR')).toBe(3);
	});

	it('calls a method read as a member, as VBA does without parentheses', () => {
		const k = new K();
		expect(vbMember(k, 'ToString')).toBe('T');
		expect(vbMember(k, 'tostring')).toBe('T');
		expect(vbMember(k, 'prototype')).toBe(4);
	});
});
