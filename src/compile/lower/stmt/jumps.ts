// Labels and jumps: GoTo, GoSub/Return, On ... GoTo/GoSub, On Error and Resume. They only exist
// in flat procedures (the semantic facts send any procedure using them down the dispatch path);
// in a structured procedure a label is just a position and lowers to nothing.
import type {
	GoToStatement,
	LabelRef,
	LabelStatement,
	OnErrorStatement,
	OnGoToStatement,
	ResumeStatement,
} from 'vba-interpreter/lang';
import { exprStmt, lit, rtCall } from '../../ir/build';
import { LowerError } from '../errors';
import type { InstrBuilder } from '../flow/instructions';
import { endHeader, type StatementScope } from './context';

/** The instruction label of a VBA label or line number (labels are case-insensitive). */
export const labelName = (l: LabelRef): string => l.name.toLowerCase();

export class JumpLowerer {
	constructor(private readonly scope: StatementScope) {}

	private flat(span: { readonly span: LabelStatement['span'] }): InstrBuilder {
		const f = this.scope.sink.flat;
		if (!f) throw new LowerError('Jump outside a flat procedure', span.span);
		return f;
	}

	label(s: LabelStatement): void {
		const f = this.scope.sink.flat;
		if (!f) return;
		const n = s.label.isLineNumber ? Number(s.label.name) : undefined;
		f.label(labelName(s.label), n !== undefined && Number.isFinite(n) ? n : undefined);
	}

	goTo(s: GoToStatement): void {
		const f = this.flat(s);
		if (s.kind === 'GoTo') {
			// A jump ends a statement too: what one that failed before it dropped terminates.
			const end = endHeader(this.scope, this.scope.L.ctx.pins);
			if (end.length > 0) this.scope.sink.code(end);
			f.jump(labelName(s.label));
		} else f.push({ k: 'gosub', target: labelName(s.label), line: -1 });
	}

	ret(): void {
		const f = this.scope.sink.flat;
		// A procedure without a GoSub has nothing to return to: Return without GoSub.
		if (f) f.push({ k: 'return', line: -1 });
		else this.scope.sink.code([exprStmt(rtCall('raise', lit(3)))]);
	}

	onGoTo(s: OnGoToStatement): void {
		this.flat(s).push({
			k: 'ongoto',
			selector: this.scope.L.raw(s.selector, 2),
			targets: s.labels.map(labelName),
			gosub: s.gosub,
			line: -1,
		});
	}

	onError(s: OnErrorStatement): void {
		const f = this.flat(s);
		switch (s.action) {
			case 'goto':
				if (!s.label) throw new LowerError('On Error GoTo without a label', s.span);
				f.push({ k: 'onerror', mode: 'goto', target: labelName(s.label), line: -1 });
				return;
			case 'resumeNext':
				f.push({ k: 'onerror', mode: 'next', line: -1 });
				return;
			case 'disable':
				f.push({ k: 'onerror', mode: 'goto0', line: -1 });
				return;
			case 'clear':
				f.push({ k: 'onerror', mode: 'clear', line: -1 });
		}
	}

	resume(s: ResumeStatement): void {
		const f = this.flat(s);
		if (s.action === 'label') {
			if (!s.label) throw new LowerError('Resume without a label', s.span);
			f.push({ k: 'resume', mode: 'label', target: labelName(s.label), line: -1 });
		} else f.push({ k: 'resume', mode: s.action, line: -1 });
	}
}
