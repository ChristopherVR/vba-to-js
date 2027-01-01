import EventEmitter from 'events';
export const bus = new EventEmitter();
export function bussed(): void {
	bus.on('x', function (this: any, n: number) {
		console.log(n, this === bus);
	});
	bus.prependListener('x', () => console.log('first'));
	console.log(bus.emit('x', 3));
	bus.removeAllListeners('x');
	console.log(bus.emit('x', 4));
}
