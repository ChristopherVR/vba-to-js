// Lists that an object changes, called through an interface or a base class, seen by who made them.
import { history } from './history';
import { makers } from './makers';
import { shapes } from './shapes';
import { sinks } from './sinks';
import { sources } from './sources';
import { steps } from './steps';

export function main(): void {
	sources();
	steps();
	makers();
	shapes();
	sinks();
	history();
}
