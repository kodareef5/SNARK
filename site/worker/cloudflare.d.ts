// The Cloudflare names the list's Worker uses, written by hand: the project takes no package for them.

/** What sql.exec gives: its rows, and how many rows it read and wrote once they are read to the end. */
export interface SqlCursor {
  toArray(): Record<string, unknown>[];
  readonly rowsRead: number;
  readonly rowsWritten: number;
}

/** A Durable Object's own state. The list uses its SQLite store and its one alarm. */
export interface DurableObjectState {
  storage: {
    sql: { exec(query: string, ...bindings: (string | number)[]): SqlCursor };
    /** When the object's alarm is set for, in milliseconds since 1970, or null with none set. */
    getAlarm(): Promise<number | null>;
    /** Sets the one alarm, in place of any set before. */
    setAlarm(at: number): Promise<void>;
  };
}

/** A binding to a class of Durable Objects: the one object of a name, and a way to ask it. */
export interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
