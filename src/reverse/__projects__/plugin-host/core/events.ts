export type Handler<T> = (payload: T) => void | boolean;
export abstract class Bus<E extends Record<string, unknown>> {
  protected readonly handlers: { [K in keyof E]?: Handler<E[K]>[] } = {};
  on<K extends keyof E>(name: K, h: Handler<E[K]>): this { (this.handlers[name] ??= []).push(h); return this; }
  emit<K extends keyof E>(name: K, payload: E[K]): number {
    let n = 0;
    for (const h of this.handlers[name] ?? []) { n++; if (h(payload) === false) break; }
    this.after(String(name), n);
    return n;
  }
  protected abstract after(name: string, count: number): void;
}
