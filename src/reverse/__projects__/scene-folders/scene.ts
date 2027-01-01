import type { Node2 } from './nodes';
import { Group } from './nodes/group';
export class Scene {
	readonly root = new Group('root');
	find(n: string): Node2 | undefined {
		return [...this.root.all()].find((x) => x.name === n);
	}
	describe(): string {
		return [...this.root.all()].map((x) => x.path + ':' + x.area()).join(' ');
	}
}
