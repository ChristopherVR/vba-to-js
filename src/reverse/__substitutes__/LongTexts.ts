// Text and statements that are longer than a line of VBA.
// Комментарий → with é.
const RU =
	'Съешь же ещё этих мягких французских булок да выпей чаю. Съешь же ещё этих мягких французских булок да выпей чаю. Съешь же ещё этих мягких французских булок да выпей чаю. Съешь же ещё этих мягких французских булок да выпей чаю. Съешь же ещё этих мягких французских булок да выпей чаю. Съешь же ещё этих мягких французских булок да выпей чаю. ';
const EN =
	'The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. The quick brown fox jumps over the lazy dog, again and again. ';
export function main(): void {
	console.log(RU.length, RU.slice(-6), EN.length, EN.slice(-7));
	console.log(
		'Съешь же ещё этих мягких французских булок да выпей чаю. Съешь же ещё этих мягких французских булок да выпей чаю. '.split(
			' ',
		).length,
		`Съешь же ещё этих мягких французских булок да выпей чаю. Съешь же ещё этих мягких французских булок да выпей чаю. Съешь же ещё этих мягких французских булок да выпей чаю.  ${1 + 1} "q" \\ Привет, мир`,
	);
}
