// `require('events')` and `import { EventEmitter } from 'node:events'`: a class `EventEmitter` in
// TypeScript, with the methods that the program names.
import type * as B from '@babel/types';
import { find, id, rewrite } from '../desugar/rewrite';
import { asked, asText, namesNode } from './asking';
import type { TsModuleInput } from '../options';

/** The methods of an emitter, by what they are called; each that the program names is written. */
const METHODS: Readonly<Record<string, string>> = {
	on: `on(name: any, listener: any): this { this.keepListener(name, listener, false, false); return this; }`,
	addListener: `addListener(name: any, listener: any): this { this.keepListener(name, listener, false, false); return this; }`,
	once: `once(name: any, listener: any): this { this.keepListener(name, listener, true, false); return this; }`,
	prependListener: `prependListener(name: any, listener: any): this { this.keepListener(name, listener, false, true); return this; }`,
	off: `off(name: any, listener: any): this { this.dropListener(name, listener); return this; }`,
	removeListener: `removeListener(name: any, listener: any): this { this.dropListener(name, listener); return this; }`,
	removeAllListeners: `removeAllListeners(name?: any): this {
		this.emitterParts = name === undefined ? [] : this.emitterParts.filter((p) => p.name !== name);
		return this;
	}`,
	emit: `emit(name: any, ...args: any[]): boolean {
		const found = this.emitterParts.filter((p) => p.name === name);
		if (!found.length && name === 'error') throw args[0];
		for (const p of found) {
			if (p.once) this.emitterParts = this.emitterParts.filter((o) => o !== p);
			p.listener.call(this, ...args);
		}
		return found.length > 0;
	}`,
	listenerCount: `listenerCount(name: any): number { return this.emitterParts.filter((p) => p.name === name).length; }`,
	listeners: `listeners(name: any): any[] { return this.emitterParts.filter((p) => p.name === name).map((p) => p.listener); }`,
	eventNames: `eventNames(): any[] { return [...new Set(this.emitterParts.map((p) => p.name))]; }`,
	setMaxListeners: `setMaxListeners(count: number): this { return this; }`,
};

const emitter = (cls: string, used: ReadonlySet<string>): string => {
	const methods = Object.entries(METHODS).filter(([name]) => used.has(name.toLowerCase()));
	const has = (name: string): boolean => methods.some(([, text]) => text.includes(`this.${name}(`));
	return `class ${cls}Part {
	constructor(readonly name: any, readonly listener: any, readonly once: boolean) {}
}
export class ${cls} {
	emitterParts: ${cls}Part[] = [];
	${methods.map(([, text]) => text).join('\n\t')}
	${
		has('keepListener')
			? `keepListener(name: any, listener: any, once: boolean, first: boolean): void {
		const part = new ${cls}Part(name, listener, once);
		this.emitterParts = first ? [part, ...this.emitterParts] : [...this.emitterParts, part];
	}`
			: ''
	}
	${
		has('dropListener')
			? `dropListener(name: any, listener: any): void {
		let at = -1;
		this.emitterParts.forEach((p, i) => { if (p.name === name && p.listener === listener) at = i; });
		if (at >= 0) this.emitterParts = this.emitterParts.filter((_, i) => i !== at);
	}`
			: ''
	}
}
`;
};

const isNode = namesNode('events');
const isRequire = (n: B.Node | null | undefined): boolean => asked(n, isNode);

const isImport = (n: B.Node): n is B.ImportDeclaration =>
	n.type === 'ImportDeclaration' && isNode(n.source.value);

/** The file of the class, for the programs that ask for it; null when none does. */
export function eventsModule(
	programs: readonly B.Program[],
	used: ReadonlySet<string>,
): TsModuleInput | null {
	const asking = programs.filter(
		(p) => find(p, (n): n is B.Node => isRequire(n) || isImport(n)).length,
	);
	if (!asking.length) return null;
	const isOwn = programs.some((p) =>
		find(p, (n): n is B.ClassDeclaration | B.FunctionDeclaration =>
			/^(?:Class|Function)Declaration$/.test(n.type),
		).some((d) => d.id?.name === 'EventEmitter'),
	);
	const cls = isOwn ? 'NodeEventEmitter' : 'EventEmitter';
	for (const p of asking) inFile(p, cls, `./${cls}`);
	return { fileName: `${cls}.ts`, source: emitter(cls, used) };
}

/** Every way to ask for the class gives it by its name. */
function inFile(program: B.Program, cls: string, path: string): void {
	const whole = new Set<string>();
	const named = (local: B.Identifier): B.ImportSpecifier =>
		({ type: 'ImportSpecifier', imported: id(cls), local }) as B.ImportSpecifier;
	rewrite(program, (n) => {
		if (isImport(n)) {
			n.source = asText(path);
			n.specifiers = n.specifiers.map((x) => {
				if (x.type !== 'ImportSpecifier') whole.add(x.local.name);
				return named(x.local);
			});
		}
		if (n.type === 'VariableDeclarator' && isRequire(n.init)) {
			if (n.id.type === 'Identifier') {
				whole.add(n.id.name);
				n.id = {
					type: 'ObjectPattern',
					properties: [{ type: 'ObjectProperty', key: id(cls), value: n.id, computed: false }],
				} as unknown as B.ObjectPattern;
			} else if (n.id.type === 'ObjectPattern')
				for (const p of n.id.properties)
					if (p.type === 'ObjectProperty') Object.assign(p, { key: id(cls), shorthand: false });
		}
		if (n.type === 'CallExpression' && isRequire(n)) n.arguments = [asText(path)];
		// `require('events').EventEmitter`
		if (
			n.type === 'MemberExpression' &&
			(isRequire(n.object) || asked(n.object, (s) => s === path))
		)
			n.property = id(cls);
		return undefined;
	});
	// `events.EventEmitter`, and `EventEmitter.EventEmitter`, of what was asked for as a whole.
	rewrite(program, (n) =>
		n.type === 'MemberExpression' &&
		n.object.type === 'Identifier' &&
		whole.has(n.object.name) &&
		n.property.type === 'Identifier' &&
		n.property.name === 'EventEmitter'
			? n.object
			: undefined,
	);
}
