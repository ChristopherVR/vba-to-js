// Maps VBA names to JavaScript identifiers. Every mangled name is `<prefix>_<name>`: a lower-case
// kind prefix, an underscore, then the VBA name lower-cased (VBA names are case-insensitive) with
// any character outside [a-z0-9_] written as `$` and its UTF-16 code in hex. So no mangled name
// can equal a JavaScript keyword, a global (`globalThis`, `eval`, `Function`, `constructor`...) or
// an internal `$` name, whatever the VBA source calls its variables.
import type { JsId } from '../ir/nodes';

/** What a name stands for; each kind has its own prefix, so kinds never collide. */
export type NameKind =
	| 'local' // v_
	| 'param' // a_
	| 'module' // m_  module-level variable of a standard module
	| 'static' // s_  Static local (program or instance storage)
	| 'const' // k_
	| 'proc' // p_
	| 'class' // c_
	| 'udt' // t_
	| 'field' // f_  instance field of a class or document module
	| 'temp' // x_  compiler temporaries
	| 'label'; // l_  JavaScript loop labels

const PREFIX: Readonly<Record<NameKind, string>> = {
	local: 'v',
	param: 'a',
	module: 'm',
	static: 's',
	const: 'k',
	proc: 'p',
	class: 'c',
	udt: 't',
	field: 'f',
	temp: 'x',
	label: 'l',
};

/** The pattern every mangled identifier matches (the sandbox validator checks it). */
export const MANGLED = /^[a-z]_[a-z0-9_$]+$/;

/** Encodes a VBA name into identifier characters. */
export function sanitize(name: string): string {
	let out = '';
	for (const ch of name.toLowerCase()) {
		if (/^[a-z0-9_]$/.test(ch)) out += ch;
		else {
			for (let i = 0; i < ch.length; i++)
				out += `$${ch.charCodeAt(i).toString(16).padStart(4, '0')}`;
		}
	}
	return out === '' ? '$' : out;
}

/**
 * Mints unique identifiers within one JavaScript scope chain. A child mangler (a procedure inside
 * the program) sees its parent's names as taken, so a local never shadows a program-level name.
 */
export class NameMangler {
	private readonly taken: Set<string>;

	constructor(private readonly parent?: NameMangler) {
		this.taken = new Set();
	}

	/** A new identifier for `name` of `kind`; `qualifier` (a module name) keeps modules apart. */
	mint(kind: NameKind, name: string, qualifier?: string): JsId {
		const base = `${PREFIX[kind]}_${qualifier === undefined ? '' : `${sanitize(qualifier)}_`}${sanitize(name)}`;
		let candidate = base;
		for (let n = 2; this.isTaken(candidate); n++) candidate = `${base}_${n}`;
		this.taken.add(candidate);
		return { k: 'id', name: candidate };
	}

	/** A child scope (one procedure). */
	child(): NameMangler {
		return new NameMangler(this);
	}

	private isTaken(name: string): boolean {
		return this.taken.has(name) || (this.parent?.isTaken(name) ?? false);
	}
}
