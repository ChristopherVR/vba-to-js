import { afterEach, expect, it } from 'vitest';
import {
	CreateObject,
	Collection,
	configureHelpers,
	lateRef,
	namedArg,
	ref,
	session,
	vbCall,
	vbIndex,
	vbInvoke,
	vbMember,
	vbStoreIndex,
} from './index';

afterEach(() => {
	configureHelpers();
});

it('passes plain values to native receivers when a class could have accepted storage', () => {
	const n = ref(3);
	const candidate = lateRef(n);
	n.value = 5;
	const native = { Read: (value: number) => value };
	expect(vbCall(native, 'Read', candidate)).toBe(3);
	expect(() => vbCall(native, 'Read', namedArg('value', candidate))).toThrow(
		expect.objectContaining({ number: 445 }),
	);
	const items = new Collection();
	vbInvoke(items, 'Add', namedArg('Item', candidate));
	expect(items.Item(1)).toBe(3);
	const dictionary = CreateObject('Scripting.Dictionary');
	vbInvoke(dictionary, 'Add', 'sample', candidate);
	expect(vbIndex(dictionary, 'sample')).toBe(3);
	expect(n.value).toBe(5);
});

it('uses the session item limit for calls, indexed stores and match collections', () => {
	configureHelpers({ limits: { ...session().limits, maxCollectionItems: 1 } });
	const d = CreateObject('Scripting.Dictionary');
	vbInvoke(d, 'Add', 'a', true);
	const full = expect.objectContaining({ number: 7 });
	expect(() => vbStoreIndex(d, '', 'let', 'b', 3)).toThrow(full);
	expect(() => vbInvoke(d, 'Add', 'b', 3)).toThrow(full);
	expect(vbIndex(d, 'a')).toBe(true);
	const regex = CreateObject('VBScript.RegExp');
	regex.Global = true;
	regex.Pattern = '.';
	expect(() => vbCall(regex, 'Execute', 'ab')).toThrow(full);
});

it('exposes only VBA members, including when a key is also a JavaScript name', () => {
	const d = CreateObject('Scripting.Dictionary');
	for (const key of ['get', 'set', 'constructor', '__proto__']) {
		vbStoreIndex(d, '', 'let', key, 'data');
		expect(vbIndex(d, key)).toBe('data');
		expect(() => vbMember(d, key)).toThrow(expect.objectContaining({ number: 438 }));
	}
});
