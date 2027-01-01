// Node's `os` and `process`, as far as a macro has them: Windows, its environment, and no arguments.
import type { FunctionModule } from './functions';

export const OS: FunctionModule = {
	node: 'os',
	file: 'nodeOs',
	parts: {
		EOL: [[], String.raw`export const EOL = '\r\n';`],
		platform: [[], `export function platform(): string {\n\treturn 'win32';\n}`],
		type: [[], `export function type(): string {\n\treturn 'Windows_NT';\n}`],
		tmpdir: [
			[],
			String.raw`export function tmpdir(): string {
	const path: string = $EnvironText('TEMP') || $EnvironText('TMP') || 'C:\\Windows\\temp';
	return path.length > 3 && path.endsWith('\\') ? path.slice(0, -1) : path;
}`,
		],
		homedir: [[], `export function homedir(): string {\n\treturn $EnvironText('USERPROFILE');\n}`],
		hostname: [
			[],
			`export function hostname(): string {\n\treturn $EnvironText('COMPUTERNAME');\n}`,
		],
	},
};

export const PROCESS: FunctionModule = {
	node: 'process',
	file: 'nodeProcess',
	parts: {
		argv: [[], `export const argv: string[] = ['node', 'macro'];`],
		platform: [[], `export const platform = 'win32';`],
		exitCode: [[], `export let exitCode: any = undefined;`],
		cwd: [[], `export function cwd(): string {\n\treturn $CurrentFolder();\n}`],
		exit: [[], `export function exit(code?: any): void {\n\t$EndProgram();\n}`],
		nextTick: [
			[],
			`export function nextTick(run: any, ...args: any[]): void {
	queueMicrotask(() => run(...args));
}`,
		],
		// `process.env.NAME` and `process.stdout.write(text)`, which index.ts writes as calls of these.
		variable: [
			[],
			`export function variable(name: string): any {
	const text: string = $EnvironText(name);
	return text === '' ? undefined : text;
}`,
		],
		print: [
			[],
			`export function print(text: any): boolean {
	$PrintPart(String(text));
	return true;
}`,
		],
	},
};
