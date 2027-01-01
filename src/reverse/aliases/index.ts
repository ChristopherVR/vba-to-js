// Arrays that TypeScript shares and VBA copies. A pass over the hand-written files, before they are
// written: where an array is changed through one name and read through another, the change is
// stored in the other place too (`xs.push(1); o.list = xs`), which says nothing new in TypeScript.
// Where no statement can do that, the change is reported.
import type * as B from '@babel/types';
import type { DiagnosticBag } from '../../front/diagnostics';
import { find, id, isFunction, variable, type Made } from '../desugar/rewrite';
import type { NameAllocator } from '../names-alloc';
import type { ProgramInfo } from '../program-info';
import { placeOf } from '../desugar/shared-lists';
import { spanOf } from '../source';
import { StaticTypes } from '../static-types';
import { changeInPlace, count, insertAfter } from './edits';
import { plain, type Change, type Site } from './events';
import type { Binding } from '../desugar/steps/bindings';
import { Flow } from './flow';
import { CHANGING, isReplaced, Model } from './model';
import { Paths } from './paths';
import { isQuiet } from './quiet';
import { toldApart } from './told-apart';

/** At most this many times the program is looked at again after it was changed. */
const ROUNDS = 12;

const LIST = /^(?:BlockStatement|Program|SwitchCase)$/;

/** The site of a statement: the list that holds it. */
function siteOf(programs: readonly B.Program[], s: B.Node): Site | null {
	for (const p of programs)
		for (const n of find(p, (x): x is B.BlockStatement => LIST.test(x.type))) {
			const list = n as unknown as { body?: B.Statement[]; consequent?: B.Statement[] };
			const body = list.body ?? list.consequent ?? [];
			if (body.includes(s as B.Statement))
				return { statement: s, list: body, owner: s, key: '', part: null };
		}
	return null;
}

/** Whether a function in `fn` changes the array that a parameter is. */
const changesInside = (fn: B.Function, b: Binding, model: Model): boolean => {
	const isOf = (at: B.Node): boolean => {
		const e = plain(at);
		if (e.type === 'MemberExpression') return isOf(e.object);
		return e.type === 'Identifier' && model.binding(e) === b;
	};
	return find(fn.body, isFunction).some(
		(inner) =>
			find(inner.body, (n): n is B.Node => {
				if (n.type === 'AssignmentExpression') return isPartOf(n.left, isOf);
				if (n.type === 'UpdateExpression') return isPartOf(n.argument, isOf);
				if (n.type !== 'CallExpression') return false;
				const { callee } = n;
				if (n.arguments.some((a) => a.type === 'Identifier' && isOf(a))) return true;
				return (
					callee.type === 'MemberExpression' &&
					callee.property.type === 'Identifier' &&
					CHANGING.has(callee.property.name) &&
					isOf(callee.object)
				);
			}).length > 0,
	);
};

const isPartOf = (e: B.Node, isOf: (e: B.Node) => boolean): boolean =>
	plain(e).type === 'MemberExpression' && isOf(e);

export class SharedArrays {
	private readonly tried = new Map<B.Node, Set<string>>();
	private readonly given = new Set<string>();
	private changed = false;
	private lasting: readonly Change[] = [];
	/** The changes that nothing shows to another name of the array, by where they are. */
	readonly unshown = new Set<string>();
	private cut: readonly B.Node[] = [];

	constructor(
		private readonly program: ProgramInfo,
		private readonly names: NameAllocator,
		private readonly programs: readonly {
			readonly fileName: string;
			readonly program: B.Program;
			readonly bag: DiagnosticBag;
		}[],
	) {}

	/** Reports the tests of whether two arrays are one. */
	private compared(): void {
		for (const { fileName, program, bag } of this.programs)
			for (const n of toldApart(program, this.program.statics)) {
				this.unshown.add(placeOf(fileName, n));
				bag.error(
					'subset',
					'This asks whether two arrays are the same one, which VBA has no test for: compare what they hold, or keep an object with a field for the array',
					spanOf(n),
				);
			}
	}

	/** Whether the files were changed. */
	run(): boolean {
		this.compared();
		for (const { program } of this.programs) if (this.keepGiven(program)) this.changed = true;
		for (let round = 0; round < ROUNDS; round++) {
			const all = this.find();
			if (!all.length) {
				this.report(this.lasting);
				return this.changed;
			}
			// What a function does itself first: it then holds for each call of it.
			const done =
				all.filter((c) => c.direct && this.mend(c)).length ||
				all.filter((c) => !c.direct && this.mend(c)).length;
			if (!done) {
				this.report(all);
				return this.changed;
			}
			this.changed = true;
		}
		this.report(this.find());
		return this.changed;
	}

	/**
	 * `function f(xs) { xs = [...xs, 1]; }`: VBA would give the caller the new array too, so the
	 * function changes a variable of its own. So does one whose inner functions change the array: they
	 * have it in an object that they share, and the parameter gets it back from there.
	 */
	private keepGiven(program: B.Program): boolean {
		const model = this.model();
		const paths = new Paths(model, program);
		let done = false;
		for (const fn of find(program, isFunction)) {
			const { body } = fn;
			if (body.type !== 'BlockStatement') continue;
			fn.params.forEach((p, i) => {
				const b = p.type === 'Identifier' && paths.isList(p, null) ? model.binding(p) : undefined;
				const isInner = b && model.isCaptured(b) && changesInside(fn, b, model);
				if (!b || !(isReplaced(b) || isInner)) return;
				const given = this.names.fresh('given');
				this.given.add(given);
				const own = p as B.Identifier;
				fn.params[i] = { ...own, name: given };
				const start = variable('let', own.name, id(given));
				start.loc = own.loc ?? null;
				body.body.unshift(start);
				done = true;
			});
		}
		return done;
	}

	/** Changes of an array that another function has left in two module variables or fields. */
	private kept(flows: readonly Flow[]): Change[] {
		return flows.flatMap((flow) => {
			const paths = new Set(flows.flatMap((f) => (f === flow ? [] : [...f.lasts])));
			return paths.size ? flow.changesTo(paths) : [];
		});
	}

	private model(): Model {
		const programs = this.programs.map((p) => p.program);
		const model = new Model(this.program, new StaticTypes(this.program, programs));
		model.given = this.given;
		return model;
	}

	private find(): Change[] {
		const model = this.model();
		for (;;) {
			const flows = model.roots().map((root) => new Flow(model, root));
			const found = flows.flatMap((flow) => flow.run());
			if (flows.some((flow) => flow.lent)) continue;
			this.lasting = found.length ? [] : this.kept(flows);
			this.cut = flows.filter((flow) => flow.isCut).map((flow) => flow.root);
			return found;
		}
	}

	/** Tries what shows the change where it is needed; false when nothing new does. */
	private mend(c: Change): boolean {
		const nodeOf = (h: string): string => h.slice(0, h.indexOf('|'));
		// `rows[i] = row` is enough where `rows[0]` may be the same item.
		const byKey = [...c.repairs.keys()].filter((h) => h.includes('|x:') && c.repairs.get(h));
		const places = [...c.needed].flatMap((h) => {
			const found = nodeOf(h) ? byKey.filter((o) => nodeOf(o) === nodeOf(h)) : [];
			return found.length ? found : h;
		});
		const repairs = [...new Set(places)].flatMap((h) => c.repairs.get(h) ?? []);
		const statement = c.site.statement as B.Node & Made;
		const once = (what: string): boolean => {
			const at = c.direct ? c.node : statement;
			const known = this.tried.get(at) ?? new Set();
			this.tried.set(at, known);
			return known.size !== known.add(what).size;
		};
		if (repairs.length) {
			const isNew = repairs.filter((r) =>
				once(JSON.stringify(r, (k, v) => (k === 'loc' || k === 'from' ? undefined : v))),
			);
			if (isNew.length && insertAfter(c.site, isNew, this.names)) {
				for (const r of isNew) this.expose(r);
				return true;
			}
		}
		const programs = this.programs.map((p) => p.program);
		const model = this.model();
		for (const loop of c.counted)
			if (once(`count ${loop.loc?.start.line}:${loop.loc?.start.column}`))
				if (
					count(
						loop,
						(s) => siteOf(programs, s),
						(e) => model.kind(e),
						this.names,
					)
				)
					return true;
		if (!c.instead || !once('instead') || !changeInPlace(c, (e) => isQuiet(e, model))) return false;
		this.expose(c.instead.path);
		return true;
	}

	/** A private field that code outside of its class changes now cannot be Private in VBA. */
	private expose(code: B.Node): void {
		for (const field of this.model().expose(code))
			for (const { program, bag } of this.programs)
				if (find(program, (n): n is B.Node => n === field).length)
					bag.warning(
						'substitute',
						'An array of a private field that is changed outside of the class is stored back there: the field is Public in VBA',
						spanOf(field),
					);
	}

	private report(all: readonly Change[]): void {
		for (const fn of this.cut)
			for (const { program, bag } of this.programs)
				if (fn === program || find(program, (n): n is B.Node => n === fn).length)
					bag.warning(
						'semantics',
						'This is too long to follow every array in it: an array that has two names is a copy under each in VBA, so change it through one',
						spanOf(fn as B.Node & Made),
					);
		const seen = new Set<string>();
		for (const c of all) {
			const at = (c.direct ? c.node : c.site.statement) as B.Node & Made;
			const loc = at.loc ?? at.from;
			const home = this.programs.find((p) => find(p.program, (n): n is B.Node => n === at).length);
			const key = `${loc?.start.line}:${loc?.start.column}`;
			if (!home || !loc || seen.has(key)) continue;
			seen.add(key);
			const place = (c.node.loc ? c.node : at) as B.Node & Made;
			this.unshown.add(placeOf(home.fileName, { ...place, loc: place.loc ?? loc } as B.Node));
			const [first] = c.needed;
			const other = c.names.get(first ?? '') ?? 'another variable or field';
			home.bag.error(
				'subset',
				`This changes an array that ${other} holds too: VBA copies an array where TypeScript shares it, so ${other} would not see the change. Change the array through one name only, or store it back after the change`,
				spanOf({ loc }),
			);
		}
	}
}
