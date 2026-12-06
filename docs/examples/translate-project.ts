import { translateModules } from 'vba-to-js/translate';

const account = [
	'VERSION 1.0 CLASS',
	'BEGIN',
	'  MultiUse = -1',
	'END',
	'Attribute VB_Name = "Account"',
	'Option Explicit',
	'',
	'Public Balance As Currency',
	'',
	'Public Sub Deposit(ByVal amount As Currency)',
	'    Balance = Balance + amount',
	'End Sub',
].join('\r\n');

const module1 = [
	'Attribute VB_Name = "Module1"',
	'Option Explicit',
	'',
	'Public Sub Main()',
	'    Dim acct As New Account',
	'    Dim code As String * 4',
	'    acct.Deposit 25',
	'    code = "ACCT-25"',
	'    Debug.Print code; acct.Balance',
	'End Sub',
].join('\r\n');

// One call for the project, so Module1 knows the Account class.
const { modules, diagnostics } = translateModules([
	{ name: 'Account', kind: 'class', source: account },
	{ name: 'Module1', kind: 'standard', source: module1 },
]);

for (const m of modules) console.log(m.fileName, `${m.code.split('\n').length} lines`);
for (const d of diagnostics) {
	console.log(`${d.module}:${d.span.start.line}:${d.span.start.column}`, d.severity, d.code);
	console.log(' ', d.message);
}
