// An async function that suspend.ts cannot write as closures: an `await` in a `switch`, under a
// label, in a loop inside a `try`, or with a `finally` around it. Its body becomes a generator with a
// `yield` for each `await`, which generators.ts writes as an object that stops there, and one small
// function goes on with it when the promise it gave is settled:
//
//   return PromiseStart((promise) => driveSteps(promise, steps(), undefined, false));
import type * as B from '@babel/types';
import type { HandFile, Project } from './files';
import { NotDivided } from './not-divided';
import { privateNames } from './private-names';
import { bindsThis, exported, find, id, isFunction, rewrite, self, variable } from './rewrite';
import { code, expression } from './steps/code';
import { membersUsed, showMembers } from './steps/visible';
import { arrow, support } from './support-call';
import { ownAwaits } from './suspend-shape';

export class StepDriver {
	private name: string | null = null;

	constructor(private readonly project: Project) {}

	/** What the function does before its promise is made, and what starts it with that promise. */
	divide(
		file: HandFile,
		f: B.Function,
		statements: readonly B.Statement[],
	): { readonly before: B.Statement[]; readonly start: B.ArrowFunctionExpression } {
		const body = {
			type: 'BlockStatement',
			body: [...statements],
			directives: [],
		} as B.BlockStatement;
		const before: B.Statement[] = [];
		if (find(body, (n): n is B.Node => n.type === 'Super').length) throw new NotDivided();
		const usesThis = find(body, (n): n is B.Node => n.type === 'ThisExpression', notBinding);
		if (usesThis.length) {
			const own = this.project.names.fresh('owner');
			before.push(variable('const', own, self(), this.classOf(file, f, body)));
			rewrite(body, (n) =>
				bindsThis(n) ? false : n.type === 'ThisExpression' ? id(own) : undefined,
			);
		}
		this.turn(body);
		const made = expression('(function* (): Generator<any, any, any> { $body })()', {
			body: body.body,
		});
		const promise = this.project.names.fresh('promise');
		const start = arrow(
			[id(promise)],
			expression('$drive($promise, $made, undefined, false)', {
				...{ drive: this.driver(file), made, promise },
			}),
		);
		return { before, start };
	}

	/** Each `await` as a `yield`, and `for await` as a loop over what has to be awaited. */
	private turn(body: B.BlockStatement): void {
		rewrite(body, (n) => {
			if (isFunction(n) || n.type === 'ClassBody') return false;
			if (n.type !== 'ForOfStatement' || !n.await) return undefined;
			if (n.left.type !== 'VariableDeclaration') throw new NotDivided();
			const item = this.project.names.fresh('item');
			const [d] = n.left.declarations;
			const init = { type: 'AwaitExpression', argument: id(item) } as B.AwaitExpression;
			const own = { ...n.left, declarations: [{ ...d, init }] } as B.VariableDeclaration;
			n.left = variable('const', item, null) as B.VariableDeclaration;
			n.await = false;
			n.body = { type: 'BlockStatement', body: [own, n.body], directives: [] } as B.BlockStatement;
			return undefined;
		});
		for (const a of ownAwaits(body)) {
			const { argument } = a;
			Object.assign(a, { type: 'YieldExpression', delegate: false, argument });
		}
	}

	/** The type of `this`, whose members the object of the generator has to reach. */
	private classOf(file: HandFile, f: B.Function, body: B.Node): B.TSType {
		const found = this.project
			.classes()
			.find(
				(c) =>
					c.file === file &&
					(c.node.body.body.includes(f as B.ClassMethod) ||
						find(c.node, (n): n is B.Node => n === f).length > 0),
			);
		if (!found) return { type: 'TSAnyKeyword' } as B.TSAnyKeyword;
		if (find(body, (n): n is B.Node => n.type === 'PrivateName').length)
			privateNames(this.project, found);
		showMembers(this.project.classes(), membersUsed(body));
		return { type: 'TSTypeReference', typeName: id(found.name) } as B.TSTypeReference;
	}

	/** The name of the function that goes on with the steps, as a file calls it. */
	private driver(file: HandFile): string {
		const [home] = this.project.files;
		if (this.name === null) {
			this.name = this.project.names.fresh('driveSteps');
			this.project.drivesSteps = true;
			const [f] = code(
				`function $drive(promise: any, steps: Generator<any, any, any>, value: any, failed: boolean): any {
					const step = failed ? steps.throw(value) : steps.next(value);
					if (step.done) return step.value;
					return $goOn;
				}`,
				{
					drive: this.name,
					goOn: support('PromiseContinue', [
						id('promise'),
						expression('step.value'),
						expression('(given: any) => $drive(promise, steps, given, false)', {
							drive: this.name,
						}),
						expression('(reason: any) => $drive(promise, steps, reason, true)', {
							drive: this.name,
						}),
					]),
				},
			) as [B.FunctionDeclaration];
			home?.program.body.push(this.project.files.length > 1 ? exported(f) : f);
		}
		if (home && home !== file) this.project.share(home, file, [this.name]);
		return this.name;
	}
}

const notBinding = (n: B.Node): boolean => !bindsThis(n);
