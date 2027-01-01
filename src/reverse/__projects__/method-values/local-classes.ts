interface Plot {
	area(): number;
	name: string;
}
function shapeOf(kind: string, k: number): Plot {
	class Local implements Plot {
		constructor(readonly name: string) {}
		area(): number {
			return this.name.length * 2;
		}
	}
	if (kind === 'a') return new Local('abc');
	return new (class implements Plot {
		name = 'anon' + k;
		private f = 2;
		constructor(w: number) {
			this.f += w;
		}
		area(): number {
			return k * this.f;
		}
	})(5);
}
class Keeper {
	private n = 3;
	make(): { go(): number } {
		const me = this;
		return new (class {
			go(): number {
				return me.n * 2;
			}
		})();
	}
}
export function locals(): void {
	const a = shapeOf('a', 1),
		b = shapeOf('b', 4);
	console.log(a.name, a.area(), b.name, b.area());
	console.log(new Keeper().make().go());
	const C = class {
		v = 1;
		up(): number {
			return ++this.v;
		}
	};
	const c = new C();
	c.up();
	console.log(c.up());
}
