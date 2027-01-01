import type { Entity, Repo } from './repo';
export interface User extends Entity {
	name: string;
	roles: string[];
	address?: { city: string; zip?: string };
}
export class NotFound extends Error {
	constructor(
		readonly what: string,
		readonly id: number,
	) {
		super(`${what} ${id} not found`);
		this.name = 'NotFound';
	}
}
export class UserService {
	constructor(
		private readonly repo: Repo<User>,
		private readonly audit: (line: string) => void = () => {},
	) {}
	rename(id: number, name: string): User {
		const u = this.need(id);
		const next = { ...u, name };
		this.audit(`${u.name} -> ${name}`);
		return this.repo.save(next);
	}
	grant(id: number, ...roles: string[]) {
		const u = this.need(id);
		for (const r of roles) if (!u.roles.includes(r)) u.roles.push(r);
		this.audit(`grant ${roles.length}`);
		return u.roles.length;
	}
	private need(id: number) {
		const u = this.repo.byId(id);
		if (!u) throw new NotFound('user', id);
		return u;
	}
	cityOf(id: number) {
		return this.need(id).address?.city.toUpperCase() ?? 'n/a';
	}
	byRole() {
		const out = new Map<string, string[]>();
		for (const u of this.repo.all())
			for (const r of u.roles) {
				const l = out.get(r);
				if (l) l.push(u.name);
				else out.set(r, [u.name]);
			}
		return out;
	}
}
