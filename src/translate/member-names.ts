// How the project spells the members its classes declare.
import type { BoundProgram } from 'vba-interpreter/semantic';
import { implementedBy } from './members';

export class MemberNames {
	private members: Map<string, string> | undefined;

	constructor(private readonly bound: BoundProgram) {}

	/**
	 * The declared spelling of a member called late bound (VBA names are case-insensitive, object
	 * members in JavaScript are not): the project's class members, else the name as written.
	 */
	declared(name: string): string {
		if (!this.members) {
			this.members = new Map();
			for (const m of this.bound.modules) {
				if (!m.perInstance) continue;
				for (const v of m.variables) this.members.set(v.name.toLowerCase(), v.name);
				for (const e of m.events) this.members.set(e.name.toLowerCase(), e.name);
				for (const g of m.groups.values()) {
					const iface = implementedBy(m, g.name);
					const own = iface ? g.name.slice(iface.name.length + 1) : g.name;
					this.members.set(own.toLowerCase(), own);
				}
			}
		}
		return this.members.get(name.toLowerCase()) ?? name;
	}
}
