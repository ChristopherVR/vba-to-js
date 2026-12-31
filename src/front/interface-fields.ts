// A Public variable of an interface is a property for the classes that implement it. Most of the
// time a field says the same in TypeScript. It does not where a class also has a member of that
// name (`Public Size` beside `Shape_Size`), where two interfaces declare the name, or where the
// class has both a Property Let and a Property Set for a Variant, or where a procedure of the class
// waits, as an accessor cannot. Such a variable is read as a private one with Property procedures,
// written after the module so that no line moves. An interface that no code creates an object of
// keeps no value: its procedures are empty.
import type { BoundModule, BoundProgram, VariableSymbol } from 'vba-interpreter/semantic';
import type { VbaModuleInput } from './project';

/** A Public variable that is read as a property. */
export interface InterfaceField {
	readonly name: string;
	/** The private variable with its value, where the interface has objects of its own. */
	readonly held: string | null;
	/** The variable declared before it, if any. */
	readonly after: string | null;
	/** `Public Size As Double`. */
	readonly declaration: string;
}

export interface InterfaceFields {
	readonly inputs: readonly VbaModuleInput[];
	/** The variables, by the lower-case name of their module. */
	readonly fields: ReadonlyMap<string, readonly InterfaceField[]>;
}

/** Whether a class needs the interface's variable as a property. */
function needsProperty(
	bound: BoundProgram,
	iface: BoundModule,
	v: VariableSymbol,
	methods: ReadonlySet<string>,
): boolean {
	const key = v.name.toLowerCase();
	return bound.modules.some((m) => {
		if (!m.implements.includes(iface)) return false;
		if (m.members.has(key)) return true;
		const shared = m.implements.some(
			(other) =>
				other !== iface &&
				(other.groups.has(key) ||
					other.variables.some((o) => o.isPublic && o.name.toLowerCase() === key)),
		);
		const member = `${iface.name.toLowerCase()}_${key}`;
		const group = m.groups.get(member);
		if (methods.has(`${m.name.toLowerCase()}.${member}`)) return true;
		return shared || (v.type.kind === 'variant' && !!group?.let && !!group.set);
	});
}

/**
 * The modules with such variables as properties, or undefined where there are none. `methods` are
 * the properties (`class.name`) written as methods, as their procedures wait.
 */
export function interfaceFields(
	bound: BoundProgram,
	inputs: readonly VbaModuleInput[],
	methods: ReadonlySet<string>,
): InterfaceFields | undefined {
	const interfaces = new Set(bound.modules.flatMap((m) => m.implements));
	const fields = new Map<string, InterfaceField[]>();
	const out = inputs.map((input) => {
		const module = bound.modules.find((m) => m.name.toLowerCase() === input.name.toLowerCase());
		if (!module || !interfaces.has(module)) return input;
		const isCreated = inputs.some((i) =>
			new RegExp(`\\bNew[ \\t]+(?:\\w+\\.)?${module.name}\\b`, 'i').test(i.source),
		);
		let { source } = input;
		let added = '';
		const found: InterfaceField[] = [];
		const taken = source.toLowerCase();
		for (const [at, v] of module.variables.entries()) {
			if (!v.isPublic || !needsProperty(bound, module, v, methods)) continue;
			// `Public Size As Double` on a line of its own, with or without a comment.
			const line = new RegExp(
				`^([ \\t]*)Public[ \\t]+(${v.name}[%&!#@$^]?)([ \\t]+As[ \\t]+\\w+(?:\\.\\w+)?)?(?=[ \\t]*(?:'.*)?\\r?$)`,
				'im',
			);
			const match = line.exec(source);
			if (!match) continue;
			const [, indent = '', name = '', as = ''] = match;
			let held = `m${v.name}`;
			for (let i = 2; taken.includes(held.toLowerCase()); i++) held = `m${v.name}${i}`;
			const suffix = name.slice(v.name.length);
			const store = held + suffix;
			source = source.replace(line, () => (isCreated ? `${indent}Private ${store}${as}` : ''));
			found.push({
				name: v.name,
				held: isCreated ? held : null,
				after: module.variables[at - 1]?.name ?? null,
				declaration: `Public ${name}${as}`,
			});
			const isObject = v.type.kind === 'object';
			const isVariant = v.type.kind === 'variant';
			const get = isVariant
				? `If IsObject(${held}) Then Set ${v.name} = ${held} Else ${v.name} = ${held}`
				: `${isObject ? 'Set ' : ''}${v.name} = ${held}`;
			added += `\nPublic Property Get ${name}()${as}\n${isCreated ? `    ${get}\n` : ''}End Property\n`;
			if (!isObject)
				added += `\nPublic Property Let ${v.name}(ByVal value${suffix}${as})\n${isCreated ? `    ${held} = value\n` : ''}End Property\n`;
			if (isObject || isVariant)
				added += `\nPublic Property Set ${v.name}(ByVal value${as})\n${isCreated ? `    Set ${held} = value\n` : ''}End Property\n`;
		}
		if (!found.length) return input;
		fields.set(module.name.toLowerCase(), found);
		return { ...input, source: `${source.replace(/\s*$/, '\n')}${added}` };
	});
	return fields.size ? { inputs: out, fields } : undefined;
}
