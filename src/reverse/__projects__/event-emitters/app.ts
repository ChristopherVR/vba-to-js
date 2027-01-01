import { bussed } from './bus';
import { queued } from './queue';

export function main(): void {
	queued();
	bussed();
}
