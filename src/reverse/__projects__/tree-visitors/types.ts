export interface Node<T> {
	readonly id: string;
	data: T;
	children: Node<T>[];
}
export type Visitor<T, R> = {
	enter?(n: Node<T>, depth: number): boolean | void;
	leave?(n: Node<T>, results: R[]): R;
};
export enum Order {
	Pre = 1,
	Post,
}
export const isLeaf = <T>(n: Node<T>): boolean => n.children.length === 0;
