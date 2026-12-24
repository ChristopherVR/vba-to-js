import { expect, it } from 'vitest';
import { vbStoreIndex } from './stores';
import { Collection } from './objects';

const store = (how: Parameters<typeof vbStoreIndex>[2], value: unknown) => {
	const list = new Collection();
	list.Add(1);
	return () => vbStoreIndex(list, '', how, 1, value as never);
};

it('refuses a value for an item that is no object, as a variable of its type does', () => {
	expect(store('letItem', 2)).toThrow(expect.objectContaining({ number: 424 }));
	expect(store('let', 2)).toThrow(expect.objectContaining({ number: 451 }));
	expect(store('setItem', 2)).toThrow(expect.objectContaining({ number: 424 }));
});
