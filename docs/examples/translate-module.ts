import { translateModule } from 'vba-to-js/translate';

const result = translateModule({
	name: 'Pricing',
	kind: 'standard',
	source: [
		'Option Explicit',
		'',
		"' The price after a discount, rounded to cents.",
		'Public Function Discounted(ByVal price As Currency, ByVal pct As Double) As Currency',
		'    Discounted = Round(price * (1 - pct / 100), 2)',
		'End Function',
		'',
		'Public Sub Report()',
		'    Dim p As Currency',
		'    p = Discounted(80, 15)',
		'    Debug.Print "Price: "; Format(p, "0.00")',
		'End Sub',
	].join('\r\n'),
});

console.log(result.fileName);
console.log(result.code);
console.log(`${result.diagnostics.length} diagnostics`);
// Written next to the module, so it runs with nothing installed.
console.log(result.support.map((file) => file.fileName));
