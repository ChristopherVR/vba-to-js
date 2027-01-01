import type { ModuleContext } from './context';

/** The calls that give the variables of other modules, which a module uses, their values. */
export const otherInitialisers = (ctx: ModuleContext): string[] =>
	ctx.program.uses.initialisersFor(ctx.info).map((home) => {
		const { flag, sub } = ctx.generated.initialiser(home.name);
		return `If Not ${home.name}.${flag} Then ${home.name}.${sub}`;
	});
