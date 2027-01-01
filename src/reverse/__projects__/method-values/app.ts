// Methods as values: bound, taken out of their objects, borrowed from others, replaced and optional.
import { accounts } from './accounts';
import { aliases } from './aliases';
import { borrowed } from './borrowed';
import { commands } from './commands';
import { handlers } from './handlers';
import { lasting } from './lasting';
import { locals } from './local-classes';
import { optional } from './optional-steps';
import { prototypes } from './prototypes';
import { replaced } from './replaced';
import { services } from './services';
import { stacks } from './stacks';
import { views } from './views';

export function main(): void {
	for (const part of [services, views, commands, stacks, accounts, optional]) part();
	for (const part of [borrowed, prototypes, locals, aliases, replaced, handlers, lasting]) part();
}
