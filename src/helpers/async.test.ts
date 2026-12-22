// The helpers' awaited forms: every name an asynchronous translation can write exists.
import { expect, it } from 'vitest';
import { LIBRARY_FUNCTIONS } from 'vba-interpreter/semantic';
import {
	ASSIGN_MEMBER,
	ASYNC_FORMS,
	asyncName,
	ENTER_CALL,
	INSPECT_VALUE,
	KEEPS_OBJECTS,
	LEAVE_CALL,
	MAY_GIVE_OBJECT,
	NEW_LATER,
	NEW_OBJECT,
	OWN_CELL,
	plainName,
	READ_ITEMS,
	READ_VALUE,
	READ_VALUES,
	READ_VALUES_AT,
	READY,
	WAITING_LIBRARY,
} from '../bridge/async';
import { libraryTsName } from '../bridge/names';
import * as helpers from './index';

const missing = (names: Iterable<string>) => [...names].filter((n) => !(n in helpers));

it('exports an awaited form for each helper that has one', () => {
	expect(missing([...ASYNC_FORMS].map(asyncName))).toEqual([]);
	expect(missing(ASYNC_FORMS)).toEqual([]);
	expect(
		missing([
			...[ASSIGN_MEMBER, ENTER_CALL, INSPECT_VALUE, LEAVE_CALL, NEW_LATER, NEW_OBJECT, OWN_CELL],
			...[READ_ITEMS, READ_VALUE, READ_VALUES, READ_VALUES_AT, READY],
		]),
	).toEqual([]);
	expect(missing([...KEEPS_OBJECTS, ...MAY_GIVE_OBJECT])).toEqual([]);
	expect(plainName('MsgBoxAsync')).toBe('MsgBox');
	expect(plainName('LenAsync')).toBeUndefined();
});

it('awaits every library function that waits', () => {
	const waits = LIBRARY_FUNCTIONS.filter((e) => e.async).map((e) => libraryTsName(e.name));
	expect(waits.filter((n) => n in helpers && !WAITING_LIBRARY.has(n))).toEqual([]);
});

it('reads default members until a value that is not an object', async () => {
	const inner = { Value: Promise.resolve(7) };
	const outer = { Value: Promise.resolve(inner) };
	expect(await helpers.readValue(outer)).toBe(7);
	expect(await helpers.readValues(outer, 'x', inner)).toEqual([7, 'x', 7]);
	expect(await helpers.asVariantAsync(outer)).toBe(inner);
	await expect(helpers.readValue(null)).rejects.toMatchObject({ number: 91 });
	const endless: { Value: unknown } = { Value: null };
	endless.Value = Promise.resolve(endless);
	await expect(helpers.readValue(endless)).rejects.toMatchObject({ number: 443 });
});

it('reads the objects in an array once, in a copy', async () => {
	let reads = 0;
	const cell = {
		get Value() {
			reads++;
			return Promise.resolve('b');
		},
	};
	const list = helpers.ArrayOf('a', cell, 3);
	expect(helpers.Join(await helpers.readItems(list), '-')).toBe('a-b-3');
	expect(reads).toBe(1);
	expect(helpers.IsObject(helpers.vbIndex(list, 1))).toBe(true);
	const plain = helpers.ArrayOf('a', 'b');
	expect(await helpers.readItems(plain)).toBe(plain);
});
