import { Scene } from './scene';
import { Group } from './nodes/group';
import { Sprite } from './nodes/sprite';
import * as fx from './systems/effects';
import './systems/register';
import { runSystem, systems } from './systems';
export function main(): void {
	const s = new Scene();
	const g = s.root.add(new Group('g'));
	const a = g.add(new Sprite('a', 2, 3));
	s.root.add(new Sprite('b', 1, 1));
	console.log(s.find('a') === a, s.find('zz'), s.find('a')?.parent?.name, a.area());
	console.log(systems(), runSystem('grow', s), runSystem('nope', s));
	console.log(s.describe());
	fx.log('done');
}
