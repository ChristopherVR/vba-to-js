<script setup lang="ts">
// The playground: the visitor's module is translated to TypeScript (and back to VBA) and compiled
// to JavaScript in a Worker, with each shown next to it, and Run and compare executes the macro
// compiled and then, as a benchmark, interpreted, so the output and the timings can be compared.
// The engine (playground/engine.ts) is tested on every sample; this component only shows what
// the Worker reports. The code lives in the link's hash.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { PlaygroundClient } from '../playground/client';
import { highlightJs } from '../playground/js-highlight';
import { PLAYGROUND_LIMITS } from '../playground/limits';
import type { Analysis, Executor, Outcome, Token } from '../playground/protocol';
import { SAMPLES } from '../playground/samples';
import { readShareHash, shareHash } from '../playground/share';

const client = new PlaygroundClient();
const first = SAMPLES[0]!;
const source = ref(first.source);
const sample = ref(first.name);
const analysis = ref<Analysis | null>(null);
const macro = ref('');
let wantedMacro: string | null = 'Main';
const running = ref<Executor | null>(null);
const results = ref<Partial<Record<Executor, Outcome>>>({});
const copied = ref(false);
const editor = ref<HTMLTextAreaElement | null>(null);
const highlight = ref<HTMLElement | null>(null);
/** What the right-hand pane shows. */
const output = ref<'ts' | 'vba' | 'js'>('ts');
const OUTPUTS = [
	['ts', 'TypeScript'],
	['vba', 'Back to VBA'],
	['js', 'JavaScript'],
] as const;

let analyzeTimer: ReturnType<typeof setTimeout> | undefined;
let latest = 0;

async function analyze() {
	const ticket = ++latest;
	const result = await client.analyze(source.value);
	if (ticket !== latest) return;
	analysis.value = result;
	const names = result.macros.map((m) => m.name);
	if (wantedMacro && names.includes(wantedMacro)) macro.value = wantedMacro;
	else if (!names.includes(macro.value)) macro.value = names[0] ?? '';
	wantedMacro = null;
}

watch(source, () => {
	clearTimeout(analyzeTimer);
	analyzeTimer = setTimeout(() => void analyze(), 200);
});

function pickSample() {
	const s = SAMPLES.find((x) => x.name === sample.value);
	if (!s) return;
	wantedMacro = 'Main';
	source.value = s.source;
	results.value = {};
	if (location.hash) history.replaceState(null, '', location.pathname);
}

/** Runs the macro with the compiler, then with the interpreter, one after the other. */
async function run() {
	if (!macro.value || running.value) return;
	results.value = {};
	for (const executor of ['compiled', 'interpreted'] as const) {
		running.value = executor;
		const outcome = await client.run(source.value, macro.value, executor);
		if (running.value !== executor) return;
		results.value = { ...results.value, [executor]: outcome };
	}
	running.value = null;
}

function stop() {
	const which = running.value;
	running.value = null;
	client.stop();
	if (which) results.value = { ...results.value, [which]: undefined };
	void analyze();
}

async function share() {
	history.replaceState(null, '', shareHash(source.value, macro.value || undefined));
	try {
		await navigator.clipboard.writeText(location.href);
		copied.value = true;
		setTimeout(() => (copied.value = false), 2000);
	} catch {
		// The link is in the address bar even when the clipboard is unavailable.
	}
}

function loadFromHash(): boolean {
	const shared = readShareHash(location.hash);
	if (!shared) return false;
	wantedMacro = shared.macro;
	sample.value = '';
	source.value = shared.source;
	return true;
}

const escapeHtml = (text: string) =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** VBA as HTML, coloured with the tokens of vba-interpreter's highlighter. */
function colourVba(text: string, tokens: readonly Token[]): string {
	let html = '';
	let at = 0;
	for (const t of tokens) {
		if (t.start < at || t.end > text.length) continue;
		html += escapeHtml(text.slice(at, t.start));
		html += `<span class="vba-${t.kind}">${escapeHtml(text.slice(t.start, t.end))}</span>`;
		at = t.end;
	}
	return `${html}${escapeHtml(text.slice(at))}`;
}

/** The source coloured by vba-interpreter's highlighter, drawn under the textarea. */
const highlighted = computed(() => `${colourVba(source.value, analysis.value?.tokens ?? [])}\n`);

/** The right-hand pane: its HTML, a line about it, and the problems found writing it. */
const shown = computed(() => {
	const a = analysis.value;
	if (!a) return { html: '', meta: '', problems: [] };
	if (output.value === 'ts')
		return {
			html: highlightJs(a.typescript.code),
			meta: `translated in ${ms(a.typescript.ms)}`,
			problems: a.typescript.problems,
		};
	if (output.value === 'vba')
		return {
			html: colourVba(a.reversed.code, a.reversed.tokens),
			meta: `written back in ${ms(a.reversed.ms)}`,
			problems: a.reversed.problems,
		};
	return {
		html: highlightJs(a.javascript),
		meta: `${a.javascript.length.toLocaleString('en-US')} chars, compiled in ${ms(a.compileMs)}`,
		problems: [],
	};
});

function syncScroll() {
	if (editor.value && highlight.value) {
		highlight.value.scrollTop = editor.value.scrollTop;
		highlight.value.scrollLeft = editor.value.scrollLeft;
	}
}

/** Tab indents four spaces, as the VBA editor does; Ctrl+Enter runs. */
function onKeydown(event: KeyboardEvent) {
	if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
		event.preventDefault();
		void run();
		return;
	}
	if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey) return;
	const el = event.target as HTMLTextAreaElement;
	event.preventDefault();
	const { selectionStart: s, selectionEnd: e } = el;
	source.value = `${source.value.slice(0, s)}    ${source.value.slice(e)}`;
	void nextTick(() => el.setSelectionRange(s + 4, s + 4));
}

const STATUS: Record<Outcome['status'], string> = {
	completed: 'Finished',
	end: 'Ended (End statement)',
	stop: 'Stopped at a Stop statement',
	compile: 'Compile error',
	runtime: 'Run-time error',
	limit: 'Stopped by a limit',
	cancel: 'Cancelled',
};
const ms = (n: number) =>
	n < 10 ? `${n.toFixed(1)} ms` : `${Math.round(n).toLocaleString('en-US')} ms`;

const lanes = computed(() =>
	(
		[
			['compiled', 'Compiled', 'vba-to-js'],
			['interpreted', 'Interpreted (comparison)', 'vba-interpreter'],
		] as const
	).map(([key, title, library]) => ({ key, title, library, outcome: results.value[key] })),
);

/** How the two runs compare, once both have finished. */
const verdict = computed(() => {
	const { compiled, interpreted } = results.value;
	if (!compiled || !interpreted) return '';
	const same =
		compiled.status === interpreted.status &&
		compiled.printed.join('\n') === interpreted.printed.join('\n');
	const ratio = interpreted.runMs / Math.max(compiled.runMs, 0.05);
	const speed =
		ratio >= 1.15
			? `the compiled run took ${ratio.toFixed(1)} times less time`
			: ratio <= 0.87
				? `the interpreted run took ${(1 / ratio).toFixed(1)} times less time`
				: 'both runs took about as long';
	return `${same ? 'Same output and status' : 'The output differs'}; ${speed}.`;
});

const limitsText = `${(PLAYGROUND_LIMITS.maxSteps ?? 0).toLocaleString('en-US')} steps, ${
	(PLAYGROUND_LIMITS.maxMillis ?? 0) / 1000
} seconds and ${PLAYGROUND_LIMITS.maxCallDepth} nested calls`;

function onHashChange() {
	if (loadFromHash()) void analyze();
}

onMounted(() => {
	loadFromHash();
	void analyze();
	window.addEventListener('hashchange', onHashChange);
});
onBeforeUnmount(() => {
	clearTimeout(analyzeTimer);
	window.removeEventListener('hashchange', onHashChange);
	client.stop();
});
</script>

<template>
	<div class="pg">
		<div class="pg-bar">
			<label class="pg-field">
				<span>Example</span>
				<select v-model="sample" :disabled="!!running" @change="pickSample">
					<option v-if="!sample" value="">Your code</option>
					<option v-for="s in SAMPLES" :key="s.name" :value="s.name">{{ s.title }}</option>
				</select>
			</label>
			<label class="pg-field">
				<span>Macro</span>
				<select v-model="macro" :disabled="!!running">
					<option v-for="m in analysis?.macros ?? []" :key="m.name" :value="m.name">
						{{ m.name }}{{ m.canRun ? '' : ' (cannot run)' }}
					</option>
				</select>
			</label>
			<button class="pg-run" type="button" :disabled="!!running || !macro" @click="run">
				Run and compare
			</button>
			<button type="button" :disabled="!running" @click="stop">Stop</button>
			<span class="pg-spacer" />
			<button type="button" @click="share">{{ copied ? 'Link copied' : 'Share link' }}</button>
		</div>

		<div class="pg-main">
			<div class="pg-pane">
				<div class="pg-pane-title">Module1.bas</div>
				<div class="pg-editor">
					<pre ref="highlight" class="pg-highlight" aria-hidden="true" v-html="highlighted" />
					<textarea
						ref="editor"
						v-model="source"
						class="pg-input"
						spellcheck="false"
						autocapitalize="off"
						autocomplete="off"
						aria-label="VBA source of Module1"
						@scroll="syncScroll"
						@keydown="onKeydown"
					/>
				</div>
				<ul v-if="analysis?.problems.length" class="pg-problems">
					<li v-for="(p, i) in analysis.problems" :key="i" :class="p.severity">
						Line {{ p.line }}: {{ p.message }}
					</li>
				</ul>
			</div>
			<div class="pg-pane pg-pane-js">
				<div class="pg-pane-title pg-pane-tabs">
					<span role="group" aria-label="Output" class="pg-tabs">
						<button
							v-for="[key, label] in OUTPUTS"
							:key="key"
							type="button"
							:aria-pressed="output === key"
							@click="output = key"
						>
							{{ label }}
						</button>
					</span>
					<span v-if="analysis" class="pg-pane-meta">{{ shown.meta }}</span>
				</div>
				<pre class="pg-js" :class="{ 'pg-vba': output === 'vba' }" v-html="shown.html" />
				<ul v-if="shown.problems.length" class="pg-problems">
					<li v-for="(p, i) in shown.problems" :key="i" :class="p.severity">
						Line {{ p.line }}: {{ p.message }}
					</li>
				</ul>
			</div>
		</div>

		<div class="pg-results" aria-live="polite">
			<section v-for="lane in lanes" :key="lane.key" class="pg-lane" :class="lane.key">
				<header>
					<strong>{{ lane.title }}</strong>
					<span class="pg-lib">{{ lane.library }}</span>
				</header>
				<p v-if="running === lane.key" class="pg-state">Running...</p>
				<template v-else-if="lane.outcome">
					<p
						class="pg-state"
						:class="{ failed: !['completed', 'end'].includes(lane.outcome.status) }"
					>
						{{ STATUS[lane.outcome.status]
						}}{{ lane.outcome.detail ? `: ${lane.outcome.detail}` : '' }}
					</p>
					<dl class="pg-figures">
						<div>
							<dt>Run</dt>
							<dd>{{ ms(lane.outcome.runMs) }}</dd>
						</div>
						<div>
							<dt>Prepare</dt>
							<dd>{{ ms(lane.outcome.prepareMs) }}</dd>
						</div>
						<div>
							<dt>Steps</dt>
							<dd>{{ lane.outcome.steps.toLocaleString('en-US') }}</dd>
						</div>
					</dl>
					<pre
						class="pg-immediate"
					><span v-for="(line, i) in lane.outcome.printed" :key="i" class="pg-line">{{ line }}</span><span v-if="!lane.outcome.printed.length" class="pg-empty">Nothing printed.</span></pre>
				</template>
				<p v-else class="pg-state pg-empty">Press Run and compare.</p>
			</section>
		</div>
		<p v-if="verdict" class="pg-verdict">{{ verdict }}</p>

		<p class="pg-note">
			The interpreted run is a comparison: the same macro run by vba-interpreter, which shares the
			compiler's parser and VBA rules. Each run gets at most {{ limitsText }}. <b>Prepare</b> is
			parsing and binding, plus generating and loading the JavaScript for the compiler; the two
			count steps differently (the compiler at procedure entries and loop back-edges). First runs
			include the JavaScript engine warming up: run again for steadier figures. MsgBox prints its
			prompt and answers OK, so both runs see the same answers. Nothing leaves your browser.
		</p>
	</div>
</template>

<style scoped>
.pg {
	margin: 20px 0 8px;
}
.pg-bar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px 10px;
	padding: 8px 10px;
	border: 1px solid var(--vj-rule-strong);
	border-bottom: 0;
	border-radius: 12px 12px 0 0;
	background: var(--vj-chrome);
}
.pg-field {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 14px;
}
.pg-field select {
	min-width: 120px;
	padding: 4px 8px;
	border: 1px solid var(--vj-rule-strong);
	border-radius: 6px;
	background: var(--vj-paper);
	color: var(--vj-ink);
	font: inherit;
}
.pg-bar button {
	padding: 5px 14px;
	border: 1px solid var(--vj-rule-strong);
	border-radius: 6px;
	background: var(--vj-paper);
	color: var(--vj-ink);
	font-size: 14px;
	font-weight: 500;
}
.pg-bar .pg-run::before {
	content: '';
	display: inline-block;
	margin-right: 8px;
	border: 5px solid transparent;
	border-right: 0;
	border-left: 8px solid currentColor;
}
.pg-bar .pg-run {
	border-color: var(--vj-accent);
	background: var(--vj-accent);
	color: var(--vj-on-accent);
}
.pg-bar button:enabled:hover {
	border-color: var(--vp-c-brand-1);
}
.pg-bar .pg-run:enabled:hover {
	background: var(--vp-c-brand-2);
}
.pg-bar button:focus-visible {
	outline: 2px solid var(--vp-c-brand-1);
	outline-offset: 2px;
}
.pg-bar button:disabled {
	opacity: 0.5;
	cursor: default;
}
.pg-spacer {
	flex: 1 1 0;
}
.pg-main {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
	border: 1px solid var(--vj-rule-strong);
	border-radius: 0 0 12px 12px;
	overflow: hidden;
}
.pg-pane {
	display: flex;
	flex-direction: column;
	min-width: 0;
	background: var(--vj-paper);
}
.pg-pane-js {
	border-left: 1px solid var(--vj-rule-strong);
}
.pg-pane-title {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	min-height: 31px;
	gap: 2px 10px;
	padding: 4px 10px;
	border-bottom: 1px solid var(--vj-rule);
	background: var(--vj-chrome);
	color: var(--vj-ink-2);
	font-size: 12.5px;
	font-weight: 500;
}
.pg-pane-tabs {
	align-items: center;
	padding-top: 3px;
	padding-bottom: 3px;
}
.pg-tabs {
	display: inline-flex;
	border: 1px solid var(--vj-rule-strong);
	border-radius: 4px;
	overflow: hidden;
}
.pg-tabs button {
	padding: 1px 9px;
	color: var(--vj-ink-2);
	font-size: 12.5px;
	cursor: pointer;
}
.pg-tabs button + button {
	border-left: 1px solid var(--vj-rule-strong);
}
.pg-tabs button[aria-pressed='true'] {
	background: var(--vj-accent);
	color: var(--vj-on-accent);
}
.pg-tabs button:focus-visible {
	outline: 2px solid var(--vj-accent);
	outline-offset: -2px;
}
.pg-pane-meta {
	color: var(--vj-ink-3);
	font-weight: 400;
}
.pg-editor {
	position: relative;
	height: 440px;
}
.pg-highlight,
.pg-input,
.pg-js {
	margin: 0;
	padding: 10px 12px;
	font-family: var(--vp-font-family-mono);
	font-size: 13px;
	line-height: 1.6;
	tab-size: 4;
	white-space: pre;
	overflow: auto;
}
.pg-highlight,
.pg-input {
	position: absolute;
	inset: 0;
	border: 0;
}
.pg-highlight {
	color: var(--vj-ink);
	pointer-events: none;
}
.pg-input {
	resize: none;
	background: transparent;
	color: transparent;
	caret-color: var(--vj-ink);
	outline: none;
}
.pg-input::selection {
	background: rgba(0, 0, 128, 0.25);
	color: transparent;
}
.pg-editor:focus-within {
	box-shadow: inset 0 0 0 2px var(--vj-accent);
}
.pg-js {
	height: 440px;
	color: var(--vj-ink);
	font-size: 12.5px;
	tab-size: 2;
}
.pg-js :deep(.js-keyword) {
	color: var(--vj-keyword);
}
.pg-js :deep(.js-string) {
	color: var(--vj-string);
}
.pg-js :deep(.js-comment) {
	color: var(--vj-comment);
}
.pg-js.pg-vba {
	font-size: 13px;
	tab-size: 4;
}
.pg-problems {
	margin: 0 !important;
	padding: 6px 12px !important;
	list-style: none !important;
	border-top: 1px solid var(--vj-rule);
	font-size: 13px;
}
.pg-problems li {
	margin: 2px 0 !important;
}
.pg-problems .error {
	color: var(--vj-red);
}
.pg-results {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
	gap: 12px;
	margin-top: 12px;
}
.pg-lane {
	padding: 10px 12px;
	border: 1px solid var(--vj-rule-strong);
	border-top: 3px solid var(--vj-rule-strong);
	border-radius: 4px;
	background: var(--vj-paper);
}
.pg-lane.compiled {
	border-top-color: var(--vj-accent);
}
.pg-lane header {
	display: flex;
	align-items: baseline;
	gap: 8px;
}
.pg-lib {
	color: var(--vj-ink-3);
	font-family: var(--vp-font-family-mono);
	font-size: 12.5px;
}
.pg-state {
	margin: 6px 0 !important;
	color: var(--vj-ink-2);
	font-size: 13.5px;
	line-height: 1.5 !important;
}
.pg-state.failed {
	color: var(--vj-red);
}
.pg-figures {
	display: flex;
	flex-wrap: wrap;
	gap: 4px 18px;
	margin: 0 0 8px;
	font-size: 13px;
}
.pg-figures div {
	display: flex;
	gap: 6px;
}
.pg-figures dt {
	color: var(--vj-ink-3);
}
.pg-figures dd {
	margin: 0;
	color: var(--vj-ink);
	font-weight: 500;
	font-variant-numeric: tabular-nums;
}
.pg-immediate {
	max-height: 220px;
	margin: 0;
	padding: 8px 10px;
	border: 1px solid var(--vj-rule);
	border-radius: 6px;
	background: var(--vj-chrome);
	color: var(--vj-ink);
	font-family: var(--vp-font-family-mono);
	font-size: 12.5px;
	line-height: 1.6;
	overflow: auto;
}
.pg-line {
	display: block;
	white-space: pre;
}
.pg-empty {
	color: var(--vj-ink-3);
}
.pg-verdict {
	margin: 10px 0 0 !important;
	color: var(--vj-ink);
	font-weight: 500;
}
.pg-note {
	margin: 10px 0 0 !important;
	color: var(--vj-ink-2);
	font-size: 13.5px;
}
.pg button:focus-visible,
.pg select:focus-visible {
	outline: 2px solid var(--vj-accent);
	outline-offset: 2px;
}
@media (max-width: 760px) {
	.pg-main,
	.pg-results {
		grid-template-columns: minmax(0, 1fr);
	}
	.pg-pane-js {
		border-left: 0;
		border-top: 1px solid var(--vj-rule-strong);
	}
	.pg-editor,
	.pg-js {
		height: 340px;
	}
}
</style>
