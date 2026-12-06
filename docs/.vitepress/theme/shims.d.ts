// Module types for the theme's non-TypeScript imports, for `bun run typecheck`.
declare module '*.vue' {
	import type { DefineComponent } from 'vue';
	const component: DefineComponent<object, object, unknown>;
	export default component;
}
declare module '*.css';
declare module '*?raw' {
	const text: string;
	export default text;
}
/** Vite's eager `import.meta.glob`, the one form the theme uses. */
interface ImportMeta {
	glob<T = unknown>(
		pattern: string,
		options: { readonly query?: string; readonly import?: string; readonly eager: true },
	): Record<string, T>;
}
