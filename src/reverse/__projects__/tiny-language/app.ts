import { parse, type Node as Ast } from './lib/parser';
import { print } from './lib/printer';
export function main(): void {
	const src =
		'let x = 3; let y = x * (2 + 4) - -1; if (y > 10) { print y; x = 0; } else { print "small"; } while (x < 3) { x = x + 1; } print x;';
	const ast = parse(src);
	console.log(print(ast));
	const env = new Map<string, number | string>();
	const out: (number | string)[] = [];
	const ev = (n: Ast): number | string => {
		switch (n.kind) {
			case 'num':
			case 'str':
				return n.value;
			case 'var': {
				const v = env.get(n.name);
				if (v === undefined) throw new Error(`unknown ${n.name}`);
				return v;
			}
			case 'bin': {
				const [l, r] = [ev(n.left), ev(n.right)];
				if (typeof l === 'string' || typeof r === 'string') return `${l}${r}`;
				switch (n.op) {
					case '+':
						return l + r;
					case '-':
						return l - r;
					case '*':
						return l * r;
					case '/':
						return l / r;
					case '<':
						return l < r ? 1 : 0;
					default:
						return l > r ? 1 : 0;
				}
			}
			case 'neg':
				return -ev(n.arg);
			case 'set': {
				const v = ev(n.value);
				env.set(n.name, v);
				return v;
			}
			case 'print':
				out.push(ev(n.arg));
				return 0;
			case 'if':
				return ev(ev(n.test) ? n.then : (n.else ?? { kind: 'block', body: [] }));
			case 'while':
				while (ev(n.test)) ev(n.body);
				return 0;
			case 'block':
				n.body.forEach(ev);
				return n.body.length;
		}
	};
	ev(ast);
	console.log(out, [...env]);
	for (const bad of ['let = 3;', 'print z;', 'print (1;'])
		try {
			ev(parse(bad));
		} catch (e) {
			console.log((e as Error).message);
		}
}
