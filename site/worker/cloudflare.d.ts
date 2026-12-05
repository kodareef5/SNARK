// The Cloudflare names the list's Worker uses, written by hand: the project takes no package for them.

/** What sql.exec gives: its rows, and how many rows it wrote once they are read to the end. */
export interface SqlCursor {
  toArray(): Record<string, unknown>[];
  readonly rowsWritten: number;
}

/** A Durable Object's own state. The list uses its SQLite store and nothing else. */
export interface DurableObjectState {
  storage: { sql: { exec(query: string, ...bindings: (string | number)[]): SqlCursor } };
}

/** A binding to a class of Durable Objects: the one object of a name, and a way to ask it. */
export interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
