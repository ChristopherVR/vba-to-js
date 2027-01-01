import './all';
import { make, names } from './registry';
export function main(): void {
	console.log(names().join());
	console.log(make('star', 3), make('b', 2), make('z', 1));
}
