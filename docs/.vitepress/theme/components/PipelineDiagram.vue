<script setup lang="ts">
// The two jobs over one front end: the VBA is parsed and checked once, then the translator turns
// it into TypeScript to read and keep, and the compiler into audited JavaScript that runs at
// once. Plain HTML, so it reflows on a phone and follows the colour scheme.
import { withBase } from 'vitepress';

defineProps<{ translatorReady?: boolean }>();
</script>

<template>
	<figure class="flow" aria-label="How vba-to-js turns VBA into JavaScript">
		<div class="flow-front">
			<div class="flow-box flow-yours">
				<strong>Your VBA</strong>
				<span>Standard, class and document modules</span>
			</div>
			<div class="flow-arrow" aria-hidden="true" />
			<div class="flow-box">
				<strong>Read and check</strong>
				<span>Names, types and compile errors</span>
				<span class="flow-source">Same parser and VBA rules as vba-interpreter</span>
			</div>
		</div>
		<div class="flow-lanes">
			<section class="flow-lane">
				<h4>Translate: read and keep it</h4>
				<ol>
					<li class="flow-box">
						<strong>TypeScript</strong>
						<span>Readable code that keeps the VBA names and types</span>
					</li>
					<li class="flow-box flow-out">
						<strong>Plain TypeScript, no package</strong>
						<span>The few helpers it uses (Format, Err, arrays) can be written into the file</span>
						<a :href="withBase('/api/helpers/')"><code>vba-to-js/helpers</code></a>
					</li>
					<li class="flow-box">
						<strong>Back to VBA</strong>
						<span>The reverse direction, for a round trip</span>
					</li>
				</ol>
				<p v-if="!translatorReady" class="flow-note">
					The translator is being built: today the helpers are published.
				</p>
			</section>
			<section class="flow-lane">
				<h4>Compile: run it</h4>
				<ol>
					<li class="flow-box">
						<strong>Lower and emit</strong>
						<span>Plain JavaScript functions with step, time and depth checks</span>
					</li>
					<li class="flow-box">
						<strong>Audit and load</strong>
						<span>Parsed again and checked; sees only its runtime object <code>$</code></span>
					</li>
					<li class="flow-box flow-out">
						<strong>Run</strong>
						<span>Against your objects, inside its limits</span>
						<a :href="withBase('/guide/getting-started')"><code>compileProgram</code></a>
					</li>
				</ol>
			</section>
		</div>
	</figure>
</template>

<style scoped>
.flow {
	margin: 28px 0;
	container-type: inline-size;
}
.flow-front {
	display: grid;
	grid-template-columns: minmax(0, 1fr) 26px minmax(0, 1fr);
	align-items: center;
}
.flow-box {
	display: flex;
	flex-direction: column;
	gap: 3px;
	margin: 0 !important;
	padding: 10px 12px;
	border: 1px solid var(--vj-rule-strong);
	border-radius: 5px;
	background: var(--vj-paper);
	font-size: 13.5px;
	line-height: 1.45;
}
.flow-box strong {
	color: var(--vj-ink);
	font-weight: 600;
}
.flow-box span {
	color: var(--vj-ink-2);
}
.flow-box a {
	align-self: flex-start;
	font-size: 12.5px;
}
.flow-yours {
	border-color: var(--vj-green);
	border-width: 1.5px;
}
.flow-out {
	border-color: var(--vj-accent);
	border-width: 1.5px;
}
.flow-box .flow-source {
	color: var(--vj-ink-3);
	font-size: 12.5px;
	font-style: italic;
}
.flow-arrow {
	position: relative;
	height: 2px;
	margin: 0 4px;
	background: var(--vj-rule-strong);
}
.flow-arrow::after {
	content: '';
	position: absolute;
	right: -2px;
	top: -4px;
	border: 5px solid transparent;
	border-left-color: var(--vj-rule-strong);
}
.flow-lanes {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
	gap: 14px;
	margin-top: 14px;
}
.flow-lane {
	padding: 10px 12px 12px;
	border: 1px dashed var(--vj-rule-strong);
	border-radius: 6px;
	background: var(--vj-accent-soft);
}
.flow-lane h4 {
	margin: 0 0 8px !important;
	color: var(--vj-accent);
	font-size: 13px;
	font-weight: 600;
	letter-spacing: 0.02em;
	text-transform: uppercase;
}
.flow-lane ol {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 0 !important;
	padding: 0 !important;
	list-style: none !important;
}
.flow-lane ol > li + li {
	position: relative;
}
.flow-lane ol > li + li::before {
	content: '';
	position: absolute;
	left: 18px;
	top: -9px;
	height: 8px;
	border-left: 2px solid var(--vj-rule-strong);
}
.flow-note {
	margin: 8px 0 0 !important;
	color: var(--vj-ink-3);
	font-size: 12.5px;
	line-height: 1.5 !important;
}
@container (max-width: 620px) {
	.flow-front {
		grid-template-columns: minmax(0, 1fr);
		gap: 10px;
	}
	.flow-arrow {
		display: none;
	}
	.flow-lanes {
		grid-template-columns: minmax(0, 1fr);
	}
}
</style>
