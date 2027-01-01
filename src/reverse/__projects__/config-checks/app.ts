import * as config from './config';
import { int, list, optional, shape, str, type Check } from './validate';
interface User {
	name: string;
	age: number;
	tags: string[];
	boss: { name: string };
}
const user: Check<User> = shape<User>({
	name: str,
	age: int(0, 150),
	tags: optional(list(str), ['none']),
	boss: shape({ name: str }),
});
export function main(): void {
	const c = config.merge(
		config.defaults,
		{ port: 8080, nested: { deep: { n: 2 } } },
		{ tags: [], when: 'now' },
	);
	console.log(c, config.defaults.port, config.defaults.nested.deep.n);
	for (const [k, x] of config.walk(c)) console.log(k, x);
	console.log(config.env('# c\nA=1\n B="x = y" \n\nC='));
	for (const text of [
		'{"name":"Ann","age":30,"boss":{"name":"Bo"}}',
		'{"name":1,"age":200,"tags":["a",2,null],"boss":{}}',
		'[]',
		'5',
	]) {
		const r = user(JSON.parse(text), '');
		console.log(r.ok ? r.value : r.errors.join('; '));
	}
}
