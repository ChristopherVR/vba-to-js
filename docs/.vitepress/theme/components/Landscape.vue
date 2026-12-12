<script setup lang="ts">
import { withBase } from 'vitepress';
import { ref } from 'vue';

const paused = ref(false);
</script>

<template>
	<div class="landscape" :class="{ paused }">
		<div class="vista" aria-hidden="true">
			<div class="sun">
				<svg viewBox="0 0 44 44" fill="currentColor" shape-rendering="crispEdges">
					<circle cx="22" cy="22" r="22" />
				</svg>
			</div>
			<svg
				class="sky"
				viewBox="0 0 640 250"
				preserveAspectRatio="none"
				shape-rendering="crispEdges"
			>
				<defs>
					<g id="cloud">
						<path
							fill="currentColor"
							d="M0 24h9v-3h7v-5h6v-3h14V8h5V3h7V0h15v3h6v4h5v9h9v-3h12v3h5v5h13v3h13v2H0z"
						/>
						<path
							fill="currentColor"
							opacity=".68"
							d="M15 26h90v3H15zM40 31h49v1H40zM-8 21h12v2H-8zM107 18h11v2h-11z"
						/>
					</g>
					<path id="bird" d="M0 0h4v2h2v2h2V2h2V0h4v1h-3v2H9v2H8v1H6V5H5V3H3V1H0z" />
				</defs>
				<g class="drift">
					<use href="#cloud" transform="translate(302 72) scale(.77)" />
					<use href="#cloud" transform="translate(546 12) scale(.56)" />
					<use href="#cloud" transform="translate(-55 4) scale(.72)" />
				</g>
				<g class="glide">
					<use href="#bird" x="361" y="99" />
					<use href="#bird" transform="translate(348 109) scale(.65)" />
					<use href="#bird" transform="translate(381 92) scale(.55)" />
				</g>
				<path
					class="glint"
					fill="white"
					d="M146 231h21v1h-21zM188 236h12v1h-12zM218 226h32v1h-32zM251 223h12v1h-12zM281 220h9v1h-9z"
				/>
			</svg>
		</div>
		<div class="machine" aria-hidden="true">
			<img :src="withBase('/terminal.png')" alt="" width="200" height="166" />
			<svg viewBox="0 0 200 166" shape-rendering="crispEdges">
				<path class="cursor" d="M0 56h7v3H0z" />
				<g fill="#fffbea">
					<path class="steam" d="M162 113v-6h3v-5h-3v-6h2v5h3v7h-3v5z" />
					<path class="steam" d="M171 113v-5h-2v-5h2v-4h2v5h-2v3h2v6z" />
				</g>
			</svg>
		</div>
		<button
			class="motion"
			type="button"
			:aria-label="paused ? 'Play animation' : 'Pause animation'"
			@click="paused = !paused"
		>
			<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
				<path :d="paused ? 'M4 2L14 8 4 14Z' : 'M3 2h4v12H3zM9 2h4v12H9z'" />
			</svg>
		</button>
	</div>
</template>

<style scoped>
.landscape,
.vista,
.sky,
.machine svg {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
}
.landscape {
	overflow: hidden;
	background: var(--sky);
}
.vista {
	top: auto;
	height: 100%;
	background: url('/day.png') center bottom / 100% 100% no-repeat;
	image-rendering: pixelated;
}
.dark .vista {
	background-image: url('/night.png');
}
.sun {
	position: absolute;
	left: 59%;
	top: 18%;
	transform: translate(-50%, -50%);
	width: 7%;
	color: #fffad0;
}
.dark .sun {
	color: #ffe4ab;
}
.sun::before {
	content: '';
	position: absolute;
	inset: -80%;
	background: radial-gradient(closest-side, currentColor, transparent);
	opacity: 0.55;
}
.sun svg {
	display: block;
	position: relative;
}
.machine {
	position: absolute;
	bottom: 9%;
	left: calc(50% + min(8vw, 108px));
	width: min(33vw, 510px);
	animation: boot 0.6s steps(8) backwards;
}
.machine img {
	width: 100%;
	height: auto;
	image-rendering: pixelated;
}
.cursor {
	fill: var(--phosphor);
	transform: translateX(var(--cursor));
	animation: blink 1.2s steps(1) infinite;
}
.steam {
	animation: rise 3s steps(9) infinite;
}
.steam + .steam {
	animation-delay: -1.5s;
}
.drift {
	color: var(--cloud);
	animation: drift 32s linear infinite alternate;
}
.glide {
	fill: var(--birds);
	animation: glide 13s ease-in-out infinite alternate;
}
.glint {
	animation: glint 3s steps(6) infinite alternate;
}
.motion {
	position: absolute;
	display: grid;
	place-items: center;
	right: 18px;
	bottom: 16px;
	width: 34px;
	height: 34px;
	border: 1px solid #ffffff80;
	border-radius: 8px;
	background: #101733ca;
	color: white;
}
.motion:hover {
	background: #121930;
}
.motion:focus-visible {
	outline: 3px solid white;
	outline-offset: 2px;
}
.paused * {
	animation-play-state: paused;
}
@keyframes boot {
	from {
		transform: translateY(12px);
		opacity: 0;
	}
}
@keyframes blink {
	50% {
		opacity: 0;
	}
}
@keyframes rise {
	0%,
	100% {
		opacity: 0;
	}
	30%,
	55% {
		opacity: 0.94;
	}
	100% {
		transform: translate(2px, -13px);
	}
}
@keyframes glide {
	to {
		transform: translate(-24px, -17px);
	}
}
@keyframes drift {
	from {
		transform: translateX(-18px);
	}
	to {
		transform: translateX(20px);
	}
}
@keyframes glint {
	to {
		transform: translateX(10px);
		opacity: 0.25;
	}
}
@media (min-width: 1600px) {
	.machine {
		left: 59%;
	}
}
@media (max-width: 960px) {
	.machine {
		width: 38vw;
		left: 56%;
	}
	.drift use:first-child {
		display: none;
	}
}
@media (max-width: 760px) {
	.vista {
		width: 200%;
		left: auto;
		right: 0;
		height: min(79vw, 420px);
		max-width: 1075px;
	}
	.machine {
		width: min(61vw, 318px);
		bottom: min(6vw, 35px);
		left: auto;
		right: 16%;
	}
	.motion {
		right: 10px;
		bottom: 10px;
	}
}
@media (prefers-reduced-motion: reduce) {
	.motion {
		display: none;
	}
}
</style>
