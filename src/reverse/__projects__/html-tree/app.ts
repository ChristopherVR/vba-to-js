import { diff } from './diff';
import { h, render, type Child, type Props } from './html';
const Card = ({ title, children }: Props & { children: Child[] }) =>
	h(
		'div',
		{ class: 'card', id: title === 'A' ? 'first' : undefined },
		h('h2', null, title as string),
		...children,
	);
const list = (items: readonly string[], on = true) =>
	h(
		'ul',
		{ hidden: !on },
		items.map((t, i) => h('li', { 'data-i': i }, t, i > 0 && h('br', null))),
	);
export function main(): void {
	const a = h(
		'main',
		null,
		h(Card, { title: 'A' }, 'x < y & "z"', 3, null, [1, [2, false]]),
		list(['one', 'two']),
	);
	console.log(render(a));
	console.log(render(h('div', { a: true }, list(['q'], false), h('p', null, 'end')), 0));
	const b = h('main', { lang: 'en' }, h(Card, { title: 'B' }, 'x'), list(['one', 'TWO', 'three']));
	for (const p of diff(a, b))
		console.log(
			p.at.join('.') || '-',
			p.type,
			p.type === 'props' ? [Object.keys(p.set), p.gone] : 'count' in p ? p.count : p.to,
		);
	console.log(diff(a, a).length, diff('a', h('b', null)), diff(h('i', null), h('b', null))[0]);
}
