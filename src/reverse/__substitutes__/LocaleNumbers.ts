// Numbers as a locale writes them, whatever the settings of the machine that runs the VBA.
const EUR = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const OPTS = { minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;
export function main(): void {
	const n = 1234567.891;
	console.log(n.toLocaleString('en-US'), n.toLocaleString('de-DE'), n.toLocaleString('en-US', OPTS));
	console.log(EUR.format(1234.5) === '1.234,50\u00a0\u20ac', EUR.format(-3).length);
	console.log(new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(-1234.5));
	console.log((0.256).toLocaleString('en-US', { style: 'percent' }), (0.2567).toLocaleString('en-US', { style: 'percent', maximumFractionDigits: 1 }));
	console.log((1234567).toLocaleString('en-IN'), (1234).toLocaleString('es-ES'), (12345).toLocaleString('es-ES'));
	console.log((2.5).toLocaleString('en-US', { maximumFractionDigits: 0 }), (0).toLocaleString('en-US'), (-0.5).toLocaleString('en-US'));
	console.log((5).toLocaleString('en-US', { minimumIntegerDigits: 2 }), (1e15).toLocaleString('en-US'), (1.005).toLocaleString('en-US', OPTS));
	console.log((1234.5).toLocaleString('en-US', { useGrouping: false }), (-0.001).toLocaleString('en-US', OPTS));
	const us = new Intl.NumberFormat('en-US');
	console.log([1000, 2000.5].map((v) => us.format(v)).join(' '));
}
