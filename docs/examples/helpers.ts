import {
	Collection,
	configureHelpers,
	Debug,
	Format,
	IntDiv,
	Round,
	UCase,
	vbAdd,
} from 'vba-to-js/helpers';

// Where Debug.Print writes; the regional settings, dialogs and clock are set here too.
const printed: string[] = [];
configureHelpers({ debug: { print: (line) => printed.push(line) } });

// VBA's library, with VBA's rules.
console.log(Round(2.5), Round(3.5)); // rounds half to even
console.log(IntDiv(7, 2), Format(1234.5, '#,##0.00'), UCase('total'));
console.log(vbAdd('1', 2)); // a Variant "1" + 2 is 3, as in VBA

const items = new Collection();
items.Add('first');
items.Add('second');
Debug.Print('Items:', Debug.Zone, items.Count);
console.log(printed);
