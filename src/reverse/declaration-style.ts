import { parseModule } from 'vba-interpreter/lang';
import { vbaComments } from './comments';
import type { ModuleContext } from './context';
import type { VbaType } from './types';

const SUFFIXES = new Map([
	['Integer', '%'],
	['Long', '&'],
	['LongLong', '^'],
	['Single', '!'],
	['Double', '#'],
	['Currency', '@'],
	['String', '$'],
]);

const defaults = new WeakMap<ModuleContext, Map<string, string>>();

/** The original DefType pragmas may have been edited or stripped. Restore an
 * omitted type only if the retained declaration still gives that type. */
function defaultType(ctx: ModuleContext, name: string): string | undefined {
	let table = defaults.get(ctx);
	if (!table) {
		table = new Map();
		defaults.set(ctx, table);
		const options = ctx.info.comments
			.flatMap(vbaComments)
			.filter((c) => c.kind === 'pragma' && /^Def\w+\s/i.test(c.text))
			.map((c) => c.text);
		const { module, diagnostics } = parseModule(options.join('\n'));
		if (diagnostics.length) return;
		for (const m of module.members) {
			if (m.kind !== 'DefTypeStatement') continue;
			for (const { from, to } of m.ranges) {
				for (let c = from.charCodeAt(0); c <= to.charCodeAt(0); c++)
					table.set(String.fromCharCode(c), m.type);
			}
		}
	}
	return table.get(name.charAt(0).toUpperCase());
}

/** A suffix, an omitted type (empty string) or undefined for the ordinary As clause. */
export function shortType(ctx: ModuleContext, name: string, type: VbaType): string | undefined {
	if (ctx.handwritten || type.array || type.object || type.fixedStringWidth !== undefined) return;
	if (type.declarationStyle === 'suffix') return SUFFIXES.get(type.name);
	if (type.declarationStyle === 'default' && defaultType(ctx, name) === type.name) return '';
}
