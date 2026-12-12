// The documentation theme: VitePress's default layout with the site's own palette, type and
// components (a sibling of the vba-interpreter site's theme). The playground is loaded only on
// its page, and its Worker only when it first compiles.
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/400-italic.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/latin-700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import { defineAsyncComponent } from 'vue';
import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme-without-fonts';
import './style.css';
import HomePage from './components/HomePage.vue';
import PipelineDiagram from './components/PipelineDiagram.vue';

const theme: Theme = {
	extends: DefaultTheme,
	enhanceApp({ app }) {
		app.component('HomePage', HomePage);
		app.component('PipelineDiagram', PipelineDiagram);
		app.component(
			'JsPlayground',
			defineAsyncComponent(() => import('./components/Playground.vue')),
		);
	},
};

export default theme;
