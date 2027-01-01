import type { Node } from './parser';
export function print(n: Node, pad = ''): string {
	switch (n.kind) {
		case 'num':
			return `${n.value}`;
		case 'str':
			return JSON.stringify(n.value);
		case 'var':
			return n.name;
		case 'neg':
			return `-${print(n.arg)}`;
		case 'bin':
			return `(${print(n.left)} ${n.op} ${print(n.right)})`;
		case 'set':
			return `${pad}${n.fresh ? 'let ' : ''}${n.name} = ${print(n.value)}`;
		case 'print':
			return `${pad}print ${print(n.arg)}`;
		case 'while':
			return `${pad}while ${print(n.test)}\n${print(n.body, pad + '  ')}`;
		case 'if':
			return `${pad}if ${print(n.test)}\n${print(n.then, pad + '  ')}${n.else ? `\n${pad}else\n${print(n.else, pad + '  ')}` : ''}`;
		case 'block':
			return n.body.map((b) => print(b, pad)).join('\n');
	}
}
