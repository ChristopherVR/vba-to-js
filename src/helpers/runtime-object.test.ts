import { afterEach, expect, it } from 'vitest';
import {
	CreateObject,
	configureHelpers,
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
