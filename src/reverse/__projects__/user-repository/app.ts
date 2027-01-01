import { CountingRepo } from './lib/repo';
import { NotFound, UserService, type User } from './lib/service';
export function main(): void {
	const log: string[] = [];
	const repo = new CountingRepo<User>([
		{ id: 1, name: 'Ann', roles: ['admin'], address: { city: 'Oslo' } },
		{ id: 2, name: 'Bo', roles: [] },
	]);
	const s = new UserService(repo, (l) => log.push(l));
	console.log(
		s.rename(2, 'Bob').name,
		s.grant(2, 'dev', 'admin', 'dev'),
		s.cityOf(1),
		s.cityOf(2),
		log,
	);
	try {
		s.rename(9, 'x');
	} catch (e) {
		if (e instanceof NotFound) console.log(e.name, e.message, e.id + 1, e instanceof Error);
		else throw e;
	}
	for (const [r, names] of s.byRole()) console.log(r, names);
	console.log(
		repo.calls,
		repo.remove(1),
		repo.remove(1),
		repo.all().map((u) => `${u.id}:${u.roles.join('/')}`),
	);
}
