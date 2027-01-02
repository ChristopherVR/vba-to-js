// `Object.create(parent.vars)`: an object of data that finds in another one what it lacks itself, as
// scopes of interpreters do. What the other holds is known only when the program runs, so each one
// is a Proxy (see proxies.ts) that asks its own fields first. `Object.create(Box.prototype)` is an
// object of the class whose constructor does not run.
import type * as B from '@babel/types';
import type { NameAllocator } from '../names-alloc';
import { spanOf } from '../source';
import { memberName, nameOf } from './constructor-bodies';
import { declared, type HandFile } from './files';
import { isMethod, ofObject } from './prototype-forms';
import { call, find, id, rewrite } from './rewrite';
import { code } from './steps/code';

const WITH_PARENT = `
const $name = (parent: any): any =>
	new Proxy({} as Record<string, any>, {
		get: (own: any, key: string): any =>
			key in own ? own[key] : parent ? parent[key] : undefined,
		has: (own: any, key: string): boolean => key in own || (!!parent && key in parent),
	});`;

export function parentObjects(files: readonly HandFile[], names: NameAllocator): void {
	for (const { program, bag } of files) {
		// (Objects with methods are made of classes, which a program cannot make others from.)
		const acting = new Set(
			find(program, (n): n is B.VariableDeclarator => n.type === 'VariableDeclarator').flatMap(
				(v) =>
					v.init?.type === 'ObjectExpression' && v.init.properties.some(isMethod)
						? (nameOf(v.id) ?? [])
						: [],
			),
		);
		const classes = new Set(
			files.flatMap((f) =>
				f.program.body.flatMap((s) => {
					const d = declared(s);
					return d.type === 'ClassDeclaration' ? (d.id?.name ?? []) : [];
				}),
			),
		);
		let name: string | null = null;
		rewrite(program, (n) => {
			const [from, more] = ofObject(n, 'create')?.arguments ?? [];
			if (!from || more || /^(?:NullLiteral|ThisExpression|SpreadElement)$/.test(from.type))
				return undefined;
			if (from.type === 'MemberExpression' && memberName(from) === 'prototype') {
				const cls = nameOf(from.object);
				const bare = { type: 'NewExpression', callee: id(cls ?? ''), arguments: [], bare: true };
				return cls && classes.has(cls) ? (bare as unknown as B.NewExpression) : undefined;
			}
			if (acting.has(nameOf(from) ?? '')) return undefined;
			name ??= names.fresh('withParent');
			return call(id(name), [from as B.Expression]);
		});
		if (!name) continue;
		for (const n of find(program, (x): x is B.ForInStatement => x.type === 'ForInStatement'))
			bag?.warning(
				'substitute',
				'for...in goes over the fields of the object itself, not those of an object that Object.create made it from',
				spanOf(n),
			);
		const at = program.body.findIndex((s) => s.type !== 'ImportDeclaration');
		program.body.splice(Math.max(at, 0), 0, ...code(WITH_PARENT, { name }));
	}
}
