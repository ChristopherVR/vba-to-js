// A small highlighter for the code the playground writes (the compiler's JavaScript and the
// translator's TypeScript): comments, strings and keywords, in the site's code colours. Both use
// a narrow subset of the language, so this is enough, and it keeps Shiki out of the page.

const PATTERN =
	/(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|\b(function|async|await|const|let|return|if|else|while|for|of|in|do|break|continue|switch|case|default|try|catch|finally|throw|new|true|false|null|undefined|import|export|from|type|interface|enum|class|constructor|extends|implements|private|readonly|get|set|this|void)\b/g;

const escapeHtml = (text: string): string =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The source as HTML with `js-comment`, `js-string` and `js-keyword` spans. */
export function highlightJs(source: string): string {
	let html = '';
	let at = 0;
	for (const match of source.matchAll(PATTERN)) {
		const start = match.index;
		html += escapeHtml(source.slice(at, start));
		const kind = match[1] ? 'comment' : match[2] ? 'string' : 'keyword';
		html += `<span class="js-${kind}">${escapeHtml(match[0])}</span>`;
		at = start + match[0].length;
	}
	return html + escapeHtml(source.slice(at));
}
