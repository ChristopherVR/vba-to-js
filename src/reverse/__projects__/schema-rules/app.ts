import { s } from './schema';
const user = s.shape({
	name: s.string().refine((n) => n.length > 1, 'is too short'),
	age: s.number().optional(),
	tags: s.list(s.string()),
	home: s
		.shape({ city: s.string(), zip: s.number().refine(Number.isInteger, 'is no integer') })
		.optional(),
});
const show = (text: string): string => {
	try {
		return JSON.stringify(user.parse(JSON.parse(text)));
	} catch (e) {
		return `! ${(e as Error).message}`;
	}
};
export function main(): void {
	console.log(show('{"name":"Ann","tags":["a","b"]}'));
	console.log(show('{"name":"A","age":"x","tags":["a",1,null],"extra":true}'));
	console.log(show('{"name":"Bob","age":3,"tags":[],"home":{"city":"Oslo","zip":1.5}}'));
	console.log(show('[1]'), show('null'), show('{"name":"Cy","tags":{}}'));
	console.log(show('{"name":"Di","tags":[],"home":{"city":"Rome","zip":12}}'));
}
