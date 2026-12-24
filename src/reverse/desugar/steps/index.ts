// Generators and iterators for a language that cannot suspend a procedure. A generator that has to
// stop at each `yield` is a class whose `moveNext` runs to the next one; what takes the values asks
// it for one at a time. An iterator written by hand gets the same members.
import type * as B from '@babel/types';
import { spanOf } from '../../source';
import type { HandFile, Project } from '../files';
import { bindsThis, find, id, isFunction, keyName, member, rewrite, self } from '../rewrite';
import { privateNames } from '../private-names';
import { capturesOf, hold } from './captures';
import { code } from './code';
import { Consumers } from './consumers';
import { Decision, findGenerators } from './decide';
import { handIterators, iterableLiterals } from './hand-iterators';
import { Helpers, stepClass } from './helpers';
import { Model, type GeneratorNode, type Source } from './model';
import { shareLists } from './shared-lists';
import { Stepper } from './stepper';
import { iteratorTypes, nameSymbols } from './symbols';

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function writeSteps(
	project: Project,
	collect: (file: HandFile, f: GeneratorNode) => void,
): void {
	// `*#walk()` is a generator like others once its name is one.
	for (const c of project.classes())
		if (c.node.body.body.some((m) => m.type === 'ClassPrivateMethod' && m.generator))
			privateNames(project, c);
	const model = new Model(project);
	nameSymbols(model);
	handIterators(model);
	iterableLiterals(model);
	findGenerators(model);
	new Decision(model).run();
	const lazy = model.sources.filter((s) => s.lazy && s.node);
	for (const s of lazy) {
		s.className = project.names.fresh(`${nameOf(model, s)}Steps`);
		if (s.owner) open(model, s);
	}
	model.changed();
	for (const s of lazy) {
		share(model, s);
		shareLists(model, s);
	}
	model.changed();
	for (const s of lazy) model.itemType(s.node as GeneratorNode);

	const helpers = new Helpers(model);
	const consumers = new Consumers(model, helpers);
	consumers.read();
	consumers.write();
	for (const write of model.later) write();
	model.changed();
	for (const s of model.sources) if (s.node && !s.lazy) collect(s.file, s.node);
	// One generator inside another is written first: it is then a function like others.
	for (const s of [...lazy].reverse()) {
		project.note(
			s.file,
			s.node as B.Node,
			`VBA cannot suspend a procedure: the generator makes an object of the class ${s.className}, whose ${model.names.moveNext} runs to the next yield`,
		);
		const cls = new Stepper(model, consumers, s).write();
		s.file.program.body.push(cls);
		model.changed();
	}
	helpers.write();
	if (model.needs.has('step') && project.files[0])
		project.files[0].program.body.push(...stepClass(model.names));
	iteratorTypes(model);
}

/** Variables of the function around a generator that change are held by an object both use. */
function share(model: Model, s: Source): void {
	for (;;) {
		const b = capturesOf(model, s.file, s.node as B.Node).changing[0];
		if (!b) return;
		if (hold(model, s.file, b)) continue;
		s.file.bag.error(
			'subset',
			`A generator that shares the changing variable ${b.name} with a loop header or a pattern has no VBA form: declare it on its own before the loop`,
			spanOf(s.node as B.Node),
		);
		return;
	}
}

/** A name for the class of a generator: its own, with that of the class it is a method of. */
function nameOf(model: Model, s: Source): string {
	const f = s.node as GeneratorNode;
	const { iterate, iterateAsync } = model.names;
	const key =
		f.type === 'ClassMethod' || f.type === 'ObjectMethod' ? keyName(f) : (f.id?.name ?? null);
	const own = key === null || key === iterate || key === iterateAsync ? '' : capital(key);
	const name = `${s.owner?.id?.name ?? ''}${own}`;
	if (name) return name;
	const variable = find(
		s.file.program,
		(n): n is B.VariableDeclarator => n.type === 'VariableDeclarator' && n.init === f,
	)[0];
	return variable?.id.type === 'Identifier' ? capital(variable.id.name) : 'Generator';
}

/** Lets the class of a method's generator reach what the method uses of its object. */
function open(model: Model, s: Source): void {
	const owner = s.owner as B.ClassDeclaration;
	const f = s.node as B.ClassMethod;
	const place = model.classes.find((c) => c.node === owner);
	if (!place) return;
	if (f.static) {
		const name = place.name;
		rewrite(f.body, (n) => {
			if (bindsThis(n)) return false;
			return n.type === 'ThisExpression' ? id(name) : undefined;
		});
	}
	if (find(f.body, (n): n is B.PrivateName => n.type === 'PrivateName').length)
		privateNames(model.project, place);
	superCalls(model, owner, f);
	const used = new Set(
		find(f.body, (n): n is B.MemberExpression => n.type === 'MemberExpression').flatMap((n) =>
			!n.computed && n.property.type === 'Identifier' ? [n.property.name] : [],
		),
	);
	for (const { node } of model.classes)
		for (const m of node.body.body) {
			if (used.has(keyName(m) ?? '')) show(m);
			if (m.type !== 'ClassMethod' || m.kind !== 'constructor') continue;
			for (const p of m.params) {
				if (p.type !== 'TSParameterProperty') continue;
				const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
				if (own.type === 'Identifier' && used.has(own.name)) show(p);
			}
		}
}

const show = (m: B.Node): void => {
	const it = m as { accessibility?: string | null };
	if (it.accessibility === 'private' || it.accessibility === 'protected')
		it.accessibility = 'public';
};

/** `super.walk()` in a generator is a call of a method of the class that makes it. */
function superCalls(model: Model, owner: B.ClassDeclaration, f: B.ClassMethod): void {
	const made = new Map<string, string>();
	rewrite(f.body, (n) => {
		if (isFunction(n) && n.type !== 'ArrowFunctionExpression') return false;
		if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return undefined;
		const { callee } = n;
		if (callee.object.type !== 'Super' || callee.property.type !== 'Identifier') return undefined;
		const key = callee.property.name;
		const count = n.arguments.length;
		let name = made.get(`${key} ${count}`);
		if (name === undefined) {
			name = model.project.names.fresh(`${key}OfBase`);
			made.set(`${key} ${count}`, name);
			const params = Array.from({ length: count }, (_, i) => `a${i + 1}: any`).join(', ');
			const args = Array.from({ length: count }, (_, i) => `a${i + 1}`).join(', ');
			const [c] = code(
				`class C extends D { $name(${params}): any { return super.$key(${args}); } }`,
				{
					name,
					key,
				},
			) as [B.ClassDeclaration];
			owner.body.body.push(...c.body.body);
		}
		n.callee = member(self(), name);
		return undefined;
	});
}
