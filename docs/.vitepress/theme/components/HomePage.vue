<script setup lang="ts">
// The home page: the two jobs, shown with a real module next to the TypeScript the translator
// writes and the JavaScript the compiler generates for it today (from a tested example, built at
// site build time), then how the pieces fit and where to go next.
import { withBase } from 'vitepress';
import { ref } from 'vue';
import { data as hero } from '../hero.data';
import { shareHash } from '../playground/share';
import { data as status } from '../status.data';
import PipelineDiagram from './PipelineDiagram.vue';

/** Which output the window shows: the translator's or the compiler's. */
const view = ref<'ts' | 'js'>('ts');

/** The playground, opened on this page's module. */
const tryHero = withBase(`/playground${shareHash(hero.source, 'Main')}`);

const jobs = [
	{
		title: 'Translate: keep it as TypeScript',
		text: 'The translator turns VBA into TypeScript a person can read, review and maintain, keeping the VBA names and types. The output is plain TypeScript: it comes with vba-helpers.js, just the few helpers it uses, so it runs in any JavaScript engine with nothing installed. The reverse direction takes it back to VBA.',
		points: [
			'Readable output, not a runtime trace',
			'Helpers for Len, Format, Err, Collection and the rest',
			'Round trips checked on the parsed program',
		],
		link: '/guide/translate',
		more: 'Translate a module',
	},
	{
		title: 'Compile: run VBA fast',
		text: 'compileProgram turns modules into JavaScript functions, audits the code and loads it in a sandbox, then runs macros against your own objects; compileToModule writes the same program as one module that carries its runtime. Loops and recursion run several times faster than interpreting the same macro.',
		points: [
			'Behaves like VBA: a conformance corpus captured from Excel passes',
			'Step, time and call-depth checks compiled into the code',
			'Generated code reaches nothing but its runtime object',
		],
		link: '/guide/getting-started',
		more: 'Compile and run a macro',
	},
];

const path = [
	{
		title: 'What it is',
		text: 'The two jobs, and what each is for.',
		link: '/guide/introduction',
	},
	{
		title: 'Translate to TypeScript',
		text: 'Translate a module and read what did not translate exactly.',
		link: '/guide/translate',
	},
	{
		title: 'Compile and run a macro',
		text: 'Compile a module, run a macro, read the result.',
		link: '/guide/getting-started',
	},
	{
		title: 'Try it in the browser',
		text: 'Translate, compile and run your own VBA.',
		link: '/playground',
	},
];
</script>

<template>
	<div class="home">
		<section class="home-hero">
			<div class="home-intro">
				<h1>VBA in, JavaScript out</h1>
				<p class="home-lead">
					vba-to-js translates Visual Basic for Applications to readable TypeScript you can keep,
					and back again, and compiles VBA macros to fast, sandboxed JavaScript that runs against
					your own objects. The output is plain JavaScript or TypeScript with no runtime dependency.
				</p>
				<div class="home-actions">
					<a class="home-button primary" :href="withBase('/guide/translate')">Translate a module</a>
					<a class="home-button" :href="withBase('/guide/getting-started')">Compile a macro</a>
					<a class="home-button" :href="tryHero">Try it in the browser</a>
				</div>
				<p class="home-install"><code>npm install vba-to-js</code></p>
			</div>
			<div class="home-window">
				<figure
					class="cw"
					aria-label="A VBA module, its TypeScript translation and the compiled JavaScript"
				>
					<div class="cw-title">
						<span>Module1.bas</span>
						<span class="cw-tabs" role="group" aria-label="Output">
							<button type="button" :aria-pressed="view === 'ts'" @click="view = 'ts'">
								translateModule
							</button>
							<button type="button" :aria-pressed="view === 'js'" @click="view = 'js'">
								compileProgram
							</button>
						</span>
						<span>{{ view === 'ts' ? 'Module1.ts' : 'JavaScript' }}</span>
					</div>
					<div class="cw-panes">
						<pre
							class="cw-code"
						><code><span v-for="(line, i) in hero.lines" :key="i" class="cw-line"><span v-for="(part, j) in line" :key="j" :class="`vba-${part.kind}`">{{ part.text }}</span></span></code></pre>
						<div class="cw-js" v-html="view === 'ts' ? hero.typescript : hero.javascript" />
					</div>
					<div class="cw-pane-title">Immediate</div>
					<pre
						class="cw-immediate"
					><code><span v-for="(line, i) in hero.output" :key="i" class="cw-line">{{ line }}</span></code></pre>
				</figure>
				<p class="home-window-note">
					<template v-if="view === 'ts'">
						A tested example. The TypeScript is what the translator writes for this module when this
						site is built.
					</template>
					<template v-else>
						The JavaScript the compiler generates for <code>Fib</code> when this site is built (line
						tracking off); <code>$g</code> is the run's step and depth guard.
					</template>
				</p>
			</div>
		</section>

		<section class="home-jobs" aria-labelledby="jobs-title">
			<h2 id="jobs-title">Two jobs, one front end</h2>
			<div class="home-jobs-grid">
				<div v-for="job in jobs" :key="job.title" class="home-job">
					<h3>{{ job.title }}</h3>
					<p>{{ job.text }}</p>
					<ul>
						<li v-for="point in job.points" :key="point">{{ point }}</li>
					</ul>
					<a :href="withBase(job.link)">{{ job.more }}</a>
				</div>
			</div>
		</section>

		<section class="home-fit" aria-labelledby="fit-title">
			<h2 id="fit-title">How it fits together</h2>
			<p>
				One front end reads and checks the VBA; the translator and the compiler both start from that
				checked program. It is built on the same parser and VBA rules as
				<a href="https://christophervr.github.io/vba-interpreter/">vba-interpreter</a>, so both
				behave alike.
			</p>
			<PipelineDiagram />
		</section>

		<section class="home-path" aria-labelledby="path-title">
			<h2 id="path-title">Learn it in four steps</h2>
			<ol>
				<li v-for="step in path" :key="step.link">
					<a :href="withBase(step.link)">{{ step.title }}</a>
					<span>{{ step.text }}</span>
				</li>
			</ol>
			<p class="home-status">
				<template v-if="status.knownFailures.length === 0">
					The compiler passes every case of the conformance corpus, captured from real Excel.
				</template>
				<template v-else>
					The compiler fails {{ status.knownFailures.length }} cases of the conformance corpus,
					captured from real Excel.
				</template>
				<a :href="withBase('/guide/compatibility')">What is supported</a>
			</p>
		</section>
	</div>
</template>

<style scoped>
.home {
	max-width: 1152px;
	margin: 0 auto;
	padding: 48px 24px 80px;
}
.home-hero {
	display: grid;
	grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.3fr);
	gap: 40px;
	align-items: center;
}
.home-intro h1 {
	margin: 0;
	color: var(--vj-ink);
	font-size: clamp(2.1rem, 4.4vw, 3.15rem);
	font-weight: 600;
	line-height: 1.08;
	letter-spacing: -0.02em;
}
.home-lead {
	max-width: 34em;
	margin: 20px 0 0;
	color: var(--vj-ink-2);
	font-size: 1.12rem;
	line-height: 1.65;
}
.home-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 10px;
	margin-top: 28px;
}
.home-button {
	display: inline-block;
	padding: 9px 18px;
	border: 1px solid var(--vj-rule-strong);
	border-radius: 4px;
	background: var(--vj-paper);
	color: var(--vj-ink);
	font-weight: 500;
	text-decoration: none;
}
.home-button:hover {
	border-color: var(--vj-accent);
}
.home-button.primary {
	border-color: var(--vj-accent);
	background: var(--vj-accent);
	color: var(--vj-on-accent);
}
.home-button.primary:hover {
	background: var(--vj-accent-hover);
}
.home-button:focus-visible,
.home a:focus-visible {
	outline: 2px solid var(--vj-accent);
	outline-offset: 2px;
}
.home-install {
	margin: 18px 0 0;
	color: var(--vj-ink-2);
}
.home-install code {
	padding: 4px 8px;
	border: 1px solid var(--vj-rule);
	border-radius: 3px;
	background: var(--vj-chrome);
	color: var(--vj-ink);
	font-family: var(--vp-font-family-mono);
	font-size: 0.9em;
}

/* The window: VBA on the left, the translated TypeScript or the generated JavaScript on the right. */
.cw {
	margin: 0;
	border: 1px solid var(--vj-rule-strong);
	border-radius: 6px;
	background: var(--vj-chrome);
	overflow: hidden;
	box-shadow:
		0 1px 0 var(--vj-rule),
		0 18px 40px -24px rgba(11, 85, 96, 0.45);
	font-size: 13px;
}
.cw-title {
	display: grid;
	grid-template-columns: 1fr auto 1fr;
	align-items: center;
	gap: 10px;
	padding: 6px 10px;
	background: var(--vj-titlebar);
	color: #fff;
	font-size: 12.5px;
	font-weight: 500;
}
.cw-title > span:last-child {
	text-align: right;
}
.cw-tabs {
	display: inline-flex;
	border: 1px solid rgba(255, 255, 255, 0.55);
	border-radius: 11px;
	overflow: hidden;
}
.cw-tabs button {
	padding: 1px 9px;
	color: #fff;
	font-family: var(--vp-font-family-mono);
	font-size: 11.5px;
	cursor: pointer;
}
.cw-tabs button + button {
	border-left: 1px solid rgba(255, 255, 255, 0.55);
}
.cw-tabs button[aria-pressed='true'] {
	background: #fff;
	color: var(--vj-titlebar);
}
.cw-tabs button:focus-visible {
	outline: 2px solid #fff;
	outline-offset: -3px;
}
.cw-panes {
	display: grid;
	grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr);
	background: var(--vj-paper);
}
.cw-code,
.cw-immediate {
	margin: 0;
	padding: 10px 12px;
	background: var(--vj-paper);
	color: var(--vj-ink);
	font-family: var(--vp-font-family-mono);
	font-size: 12px;
	line-height: 1.6;
	overflow-x: auto;
}
.cw-js {
	border-left: 1px solid var(--vj-rule-strong);
	overflow-x: auto;
}
.cw-js :deep(pre) {
	margin: 0;
	padding: 10px 12px;
	background: transparent !important;
	font-family: var(--vp-font-family-mono);
	font-size: 12px;
	line-height: 1.6;
	tab-size: 2;
}
.cw-js :deep(span) {
	color: var(--shiki-light);
}
.dark .cw-js :deep(span) {
	color: var(--shiki-dark);
}
.cw-line {
	display: block;
	min-height: 1.6em;
	white-space: pre;
}
.cw-pane-title {
	padding: 4px 10px;
	border-top: 1px solid var(--vj-rule-strong);
	background: var(--vj-chrome);
	color: var(--vj-ink-2);
	font-size: 12px;
	font-weight: 500;
}
.cw-immediate {
	border-top: 1px solid var(--vj-rule);
}
.home-window-note {
	margin: 10px 2px 0;
	color: var(--vj-ink-3);
	font-size: 12.5px;
	line-height: 1.5;
}
.home h2 {
	margin: 0 0 8px;
	color: var(--vj-ink);
	font-size: 1.45rem;
	font-weight: 600;
	letter-spacing: -0.01em;
}
.home section + section {
	margin-top: 64px;
}
.home-jobs-grid {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 28px;
	margin-top: 16px;
}
.home-job {
	padding-top: 14px;
	border-top: 2px solid var(--vj-accent);
}
.home-job h3 {
	margin: 0 0 8px;
	color: var(--vj-ink);
	font-size: 1.1rem;
	font-weight: 600;
}
.home-job p,
.home-job li {
	color: var(--vj-ink-2);
	line-height: 1.6;
}
.home-job p {
	margin: 0 0 8px;
}
.home-job ul {
	margin: 0 0 10px;
	padding-left: 18px;
	list-style: disc;
}
.home a {
	color: var(--vj-link);
	font-weight: 500;
}
.home-fit > p {
	max-width: 44em;
	margin: 0;
	color: var(--vj-ink-2);
	line-height: 1.6;
}
.home-path ol {
	display: grid;
	grid-template-columns: repeat(4, minmax(0, 1fr));
	gap: 20px;
	margin: 18px 0 0;
	padding: 0;
	list-style: none;
	counter-reset: step;
}
.home-path li {
	counter-increment: step;
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding-left: 40px;
	position: relative;
}
.home-path li::before {
	content: counter(step);
	position: absolute;
	left: 0;
	top: -1px;
	width: 28px;
	height: 28px;
	border: 1.5px solid var(--vj-accent);
	border-radius: 50%;
	color: var(--vj-accent);
	font-weight: 600;
	font-size: 14px;
	line-height: 25px;
	text-align: center;
}
.home-path li span {
	color: var(--vj-ink-2);
	font-size: 14px;
	line-height: 1.5;
}
.home-status {
	margin: 36px 0 0;
	padding-top: 16px;
	border-top: 1px solid var(--vj-rule);
	color: var(--vj-ink-2);
}
.home-status a {
	margin-left: 6px;
}
@media (max-width: 960px) {
	.home-hero {
		grid-template-columns: minmax(0, 1fr);
		gap: 32px;
	}
	.home-path ol {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
}
@media (max-width: 640px) {
	.home {
		padding-top: 28px;
	}
	.home-jobs-grid,
	.home-path ol,
	.cw-panes {
		grid-template-columns: minmax(0, 1fr);
	}
	.cw-js {
		border-left: 0;
		border-top: 1px solid var(--vj-rule-strong);
	}
}
</style>
