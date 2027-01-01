// A machine whose operations are functions by the number of an enum.
const enum Op {
	Push,
	Add,
	Mul,
	Jump,
	JumpIfZero,
	Load,
	Store,
	Print,
	Halt,
}
type Instruction = readonly [op: Op, arg?: number];
interface Machine {
	stack: number[];
	memory: Record<number, number>;
	pc: number;
	steps: number;
	out: string[];
}
const handlers: Record<Op, (m: Machine, arg: number) => boolean | void> = {
	[Op.Push]: (m, a) => {
		m.stack.push(a);
	},
	[Op.Add]: (m) => {
		m.stack.push(m.stack.pop()! + m.stack.pop()!);
	},
	[Op.Mul]: (m) => {
		m.stack.push(m.stack.pop()! * m.stack.pop()!);
	},
	[Op.Jump]: (m, a) => {
		m.pc = a;
	},
	[Op.JumpIfZero]: (m, a) => {
		if (m.stack.pop() === 0) m.pc = a;
	},
	[Op.Load]: (m, a) => {
		m.stack.push(m.memory[a] ?? 0);
	},
	[Op.Store]: (m, a) => {
		m.memory[a] = m.stack.pop()!;
	},
	[Op.Print]: (m) => {
		m.out.push(String(m.stack.at(-1)));
	},
	[Op.Halt]: () => true,
};
function assemble(source: string): Instruction[] {
	const names: Record<string, Op> = {
		push: Op.Push,
		add: Op.Add,
		mul: Op.Mul,
		jmp: Op.Jump,
		jz: Op.JumpIfZero,
		load: Op.Load,
		store: Op.Store,
		print: Op.Print,
		halt: Op.Halt,
	};
	const labels = new Map<string, number>();
	const lines: string[] = [];
	for (const raw of source.split('\n')) {
		const line = raw.replace(/;.*$/, '').trim();
		if (!line) continue;
		if (line.endsWith(':')) labels.set(line.slice(0, -1), lines.length);
		else lines.push(line);
	}
	return lines.map((line): Instruction => {
		const [name = '', arg] = line.split(/\s+/);
		const op = names[name];
		if (op === undefined) throw new SyntaxError(`unknown ${name}`);
		return arg === undefined ? [op] : [op, labels.get(arg) ?? Number(arg)];
	});
}
function execute(program: readonly Instruction[], limit = 1000): Machine {
	const m: Machine = { stack: [], memory: {}, pc: 0, steps: 0, out: [] };
	while (m.pc < program.length) {
		if (++m.steps > limit) throw new RangeError('too many steps');
		const [op, arg = 0] = program[m.pc++]!;
		if (handlers[op](m, arg)) break;
	}
	return m;
}
export function main(): void {
	const m = execute(
		assemble(
			`push 5\nstore 0\npush 1\nstore 1 ; result\nloop:\nload 0\njz end\nload 1\nload 0\nmul\nstore 1\nload 0\npush -1\nadd\nstore 0\njmp loop\nend:\nload 1\nprint\nhalt`,
		),
	);
	console.log(m.out, m.steps, m.memory);
	for (const bad of ['foo 1', 'a:\njmp a'])
		try {
			execute(assemble(bad), 50);
		} catch (e) {
			console.log((e as Error).name, (e as Error).message);
		}
}
