// Several errors in one: AggregateError, thrown and from Promise.any.
import { collected } from './collected';
import { promised } from './promised';

export async function main(): Promise<void> {
	collected();
	await promised();
}
