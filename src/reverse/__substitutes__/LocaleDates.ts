// Dates of the local time, their fields, and their text as a locale writes it.
function show(d: Date): string { return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
export function main(): void {
	const d = new Date(2024, 0, 5, 14, 3, 9);
	console.log(show(d), d.getHours(), d.getMinutes(), d.getSeconds(), d.getDay());
	console.log(d.toLocaleDateString('en-US'), d.toLocaleDateString('de-DE'), d.toLocaleDateString('en-GB'));
	console.log(d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }));
	console.log(d.toLocaleDateString('de-DE', { month: 'long', day: '2-digit', year: 'numeric' }));
	console.log(d.toLocaleTimeString('de-DE'), d.toLocaleString('en-US'), new Date(2024, 5, 6).toLocaleTimeString('en-US'), d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
	const f = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
	console.log(f.format(d), f.format(new Date(2023, 11, 31)));
	console.log(show(new Date(2024, 1, 30)));
}
