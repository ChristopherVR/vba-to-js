// Enums as values: names, lists of members, keys, and variables named like their enum.
enum ModeB {
	A = 'a',
	B = 'b',
}
enum ModeC {
	A = 'a',
	B = 'b',
}
enum ColorD {
	Red,
	Green = 5,
	Blue,
}
enum ColorE {
	Red,
	Green,
}
enum ColorF {
	Red = 1,
	Green,
}
const labelF: Record<ColorF, string> = { [ColorF.Red]: 'R', [ColorF.Green]: 'G' };
enum ModeG {
	A = 'a',
	B = 'b',
}
const labelG: Record<ModeG, string> = { [ModeG.A]: 'first', [ModeG.B]: 'second' };
const DirH = { Up: 'u', Down: 'd' } as const;
type DirH = (typeof DirH)[keyof typeof DirH];
const enum EI {
	X = 1,
	Y = X * 2,
	Z = Y + X,
}
enum LevelJ {
	Low = 1,
	High = 10,
}
enum ColorK {
	Red = 1,
	Green,
}
const LIMITK = 5;
class BoxK {
	c = ColorK.Green;
	get n(): number {
		return this.c === ColorK.Red ? LIMITK : 0;
	}
	next(c = ColorK.Red): ColorK {
		this.c = c;
		return c === ColorK.Red ? ColorK.Green : ColorK.Red;
	}
}
enum OpL {
	Add,
	Sub,
}
type StepL = { op: OpL; n: number };
const totalL = (steps: StepL[]): number =>
	steps.reduce((acc, s) => {
		switch (s.op) {
			case OpL.Add:
				return acc + s.n;
			case OpL.Sub:
				return acc - s.n;
			default:
				return acc;
		}
	}, 0);
enum SM {
	Idle,
	Busy,
}
class MachM {
	private s = SM.Idle;
	private log: SM[] = [];
	go(): this {
		this.log.push(this.s);
		this.s = this.s === SM.Idle ? SM.Busy : SM.Idle;
		return this;
	}
	get text(): string {
		return this.log.map((s) => SM[s]).join('>') + SM[this.s];
	}
}
enum EN {
	X = 1,
	Y = X * 2,
	Z = Y + X,
}
enum ColorO {
	Red = 1,
	Green,
	Blue,
}
function case1(): string {
	return (
		Object.values(ModeB).join() +
		Object.keys(ModeB).join() +
		Object.values(ModeB).includes('b' as ModeB)
	);
}
function case2(): string {
	let s = '';
	for (const m of Object.values(ModeC)) s += m;
	for (const k in ModeC) s += k;
	return s;
}
function case3(): string {
	const c: ColorD = ColorD.Blue;
	return ColorD[c] + ColorD[0] + ColorD[ColorD.Green] + String(ColorD[9]) + ColorD['Red'];
}
function case4(): string {
	const names = Object.keys(ColorE).filter((k) => isNaN(Number(k)));
	return names.join();
}
function case5(): string {
	const c = ColorF.Green;
	return labelF[c] + labelF[ColorF.Red] + Object.keys(labelF).length;
}
function case6(): string {
	const f = (mode: ModeG): string => {
		switch (mode) {
			case ModeG.A:
				return 'x' + labelG[mode];
			case ModeG.B:
				return labelG[mode];
		}
	};
	return f(ModeG.A) + f(ModeG.B);
}
function case7(): string {
	const dir: DirH = DirH.Up;
	const f = (d: DirH): string => (d === DirH.Down ? 'down' : 'up');
	return dir + f(dir) + f(DirH.Down) + Object.values(DirH).join();
}
function case8(): string {
	return [EI.X, EI.Y, EI.Z].join();
}
function case9(): string {
	const parse = (s: string): LevelJ | undefined => LevelJ[s as keyof typeof LevelJ];
	return String(parse('High')) + String(parse('Nope')) + (parse('Low') === LevelJ.Low);
}
function case10(): string {
	const b = new BoxK();
	const r = b.n;
	const d: ColorK = b.next();
	let e = ColorK.Red;
	e = d;
	return [r, b.n, d, e, ColorK.Green + 1, ColorK[b.c]].join();
}
function case11(): string {
	return (
		totalL([
			{ op: OpL.Add, n: 5 },
			{ op: OpL.Sub, n: 2 },
		]) + String(({ op: OpL.Add, n: 1 } as StepL).op === OpL.Add)
	);
}
function case12(): string {
	return new MachM().go().go().go().text;
}
function case13(): string {
	return [EN.X, EN.Y, EN.Z].join();
}
function case14(): string {
	const color = ColorO.Red;
	let c2: ColorO = ColorO.Green;
	const f = (color: ColorO): string => (color === ColorO.Red ? 'r' : ColorO[color]!);
	return color + ',' + ColorO.Green + (c2 === ColorO.Green) + f(color) + f(ColorO.Blue);
}
export function main(): void {
	console.log(case1());
	console.log(case2());
	console.log(case3());
	console.log(case4());
	console.log(case5());
	console.log(case6());
	console.log(case7());
	console.log(case8());
	console.log(case9());
	console.log(case10());
	console.log(case11());
	console.log(case12());
	console.log(case13());
	console.log(case14());
}
