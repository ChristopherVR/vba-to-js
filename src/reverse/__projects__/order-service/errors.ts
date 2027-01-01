export class DomainError extends Error {
	constructor(
		message: string,
		readonly code: string,
	) {
		super(message);
		this.name = new.target.name;
	}
}
export class NotFound extends DomainError {
	constructor(what: string, id: string) {
		super(`${what} ${id} not found`, 'NOT_FOUND');
	}
}
export class OutOfStock extends DomainError {
	constructor(readonly missing: number) {
		super(`Short of ${missing}`, 'STOCK');
	}
}
export const isDomain = (e: unknown, code?: string): e is DomainError =>
	e instanceof DomainError && (code === undefined || e.code === code);
