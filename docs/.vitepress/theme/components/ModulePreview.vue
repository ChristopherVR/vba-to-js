<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { data as hero } from '../hero.data';
import { PlaygroundClient } from '../playground/client';

const view = ref<'ts' | 'js'>('ts');
const client = new PlaygroundClient();
const output = ref(hero.output.join('\n'));
const running = ref(false);
const runs = ref(0);
let timer: ReturnType<typeof setTimeout>;

async function run() {
	running.value = true;
	timer = setTimeout(() => client.stop(), 15000);
	try {
		const result = await client.run(hero.source, 'Main', 'compiled');
		const lines = result.printed;
		output.value =
			result.status === 'completed' ? lines.join('\n') : result.detail || result.status;
	} catch {
		output.value = 'Unable to run this example. Try opening it in the playground.';
	} finally {
		clearTimeout(timer);
		running.value = false;
		runs.value++;
	}
}

onUnmounted(() => {
	clearTimeout(timer);
	client.stop();
});
</script>

<template>
	<figure class="example" aria-label="Fibonacci in VBA and its generated code">
		<div class="module">
			<header>
				<strong>Module1.bas</strong>
				<button class="run" type="button" :disabled="running" @click="run">
					<svg viewBox="0 0 12 14" width="12" height="14" fill="currentColor" aria-hidden="true">
						<path d="M1 1v12l10-6z" />
					</svg>
					{{ running ? 'Running…' : 'Compile and run' }}
				</button>
			</header>
			<pre
				tabindex="0"
				aria-label="VBA source"
			><code><span v-for="(line, n) in hero.lines" :key="n" class="source-line"><span v-for="(part, j) in line" :key="j" :class="`vba-${part.kind}`">{{part.text}}</span></span></code></pre>
		</div>
		<div class="generated">
			<header role="group" aria-label="Generated code">
				<button type="button" :aria-pressed="view === 'ts'" @click="view = 'ts'">TypeScript</button>
				<button type="button" :aria-pressed="view === 'js'" @click="view = 'js'">JavaScript</button>
			</header>
			<div
				class="listing"
				:key="view"
				tabindex="0"
				v-html="view === 'ts' ? hero.typescript : hero.javascript"
			/>
		</div>
		<div class="output">
			<header><strong>Immediate</strong><span v-if="runs && !running">Run {{ runs }}</span></header>
			<div role="status"><pre :key="runs" class="result">{{ output }}</pre></div>
		</div>
	</figure>
	<p class="note">
		{{
			view === 'ts'
				? 'The translator produces this TypeScript from the VBA module.'
				: 'The compiler generates this JavaScript for Fib with line tracking off. $g checks the step and call depth limits.'
		}}
	</p>
</template>
<style scoped>
.example {
	margin: 0;
	display: grid;
	grid-template-columns: 1fr 1fr;
	border: 1px solid var(--vp-c-border);
	border-radius: 14px;
	overflow: hidden;
	background: var(--vp-c-bg);
	box-shadow: 0 4px 0 var(--vp-c-divider);
}
.example > div {
	min-width: 0;
}
header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	padding: 0 18px;
	height: 56px;
	background: var(--vp-c-bg-soft);
	border-bottom: 1px solid var(--vp-c-divider);
	font: 500 14px var(--vp-font-family-mono);
}
strong {
	font-weight: 500;
}
button {
	font: 600 14px var(--vp-font-family-base);
	border-radius: 7px;
	padding: 7px 14px;
}
button:focus-visible,
pre:focus-visible,
.listing:focus-visible {
	outline: 2px solid var(--vp-c-brand-1);
	outline-offset: -2px;
}
.run {
	display: flex;
	align-items: center;
	gap: 8px;
	background: var(--vp-c-brand-3);
	color: var(--vp-button-brand-text);
}
.run:hover {
	background: var(--vp-c-brand-2);
}
.run:disabled {
	opacity: 0.7;
}
pre,
.listing :deep(pre) {
	padding: 20px;
	margin: 0;
	overflow: auto;
	font: 14px/1.75 var(--vp-font-family-mono);
	tab-size: 2;
}
.source-line {
	display: block;
	min-height: 1.75em;
	counter-increment: row;
}
.source-line:before {
	content: counter(row);
	display: inline-block;
	text-align: right;
	color: var(--vp-c-text-3);
	width: 2ch;
	margin-right: 22px;
}
.generated {
	border-left: 1px solid var(--vp-c-divider);
}
.generated header {
	justify-content: flex-start;
}
.generated button[aria-pressed='true'] {
	background: var(--vp-c-bg);
	color: var(--vp-c-brand-1);
	box-shadow: 0 0 0 1px var(--vp-c-border);
}
.listing {
	overflow: auto;
	max-height: 350px;
	animation: reveal 0.3s ease-out;
}
.listing :deep(pre) {
	overflow: visible;
	background: transparent !important;
}
.listing :deep(span) {
	color: var(--shiki-light);
}
.dark .listing :deep(span) {
	color: var(--shiki-dark);
}
.output {
	grid-column: 1 / -1;
	border-top: 1px solid var(--vp-c-divider);
}
.output header {
	height: 40px;
}
.note {
	font-size: 15px;
	color: var(--vp-c-text-2);
	margin-top: 14px;
}
.result {
	white-space: pre-wrap;
	overflow-wrap: anywhere;
	animation: reveal 0.38s ease-out;
}
@keyframes reveal {
	from {
		opacity: 0.3;
		transform: translateY(5px);
	}
}
@media (max-width: 900px) {
	.example {
		grid-template-columns: 1fr;
	}
	.generated {
		border-left: none;
		border-top: 1px solid var(--vp-c-divider);
	}
	pre {
		font-size: 13px;
		padding: 14px;
	}
	header {
		padding: 0 12px;
	}
	.source-line:before {
		margin-right: 12px;
	}
}
</style>
