// The fields' code comes in a file of its own (fields-late.ts), fetched the first time a session is told of a field: a
// map with none never fetches it. Until it has come, each feed message (S_FIELDS) is kept here, in order, for it.

import { S_FIELDS } from "../../shared/net/protocol.ts";
import type { FieldSet } from "../../shared/sim/field-set.ts";
import { messages } from "./readers.ts";
import type { ClientSession } from "./session.ts";

/** The most bytes one feed message takes. */
export const FIELDS_FEED_MOST = 16 * 1024;

/** What a session asks of the fields once their code has come. */
export interface SessionFields {
  /** Reads one feed message. */
  read(bytes: Uint8Array): void;
  /** The shells the own body steps tick `t` against, as the server steps it; null for none. */
  near(t: number): FieldSet | null;
  chargeLeft?(x: number, y: number, z: number): number;
  projectileShells?(x: number, y: number, z: number, reach: number): FieldSet | null;
  /** Whether a piece reaching `reach` metres from a point would stand in or across a shell that bars the own body. */
  holds(x: number, y: number, z: number, reach: number): boolean;
}

/** The fields' code, once it has come: makes a session's part. */
export const FIELDS_CODE: { make: ((s: ClientSession) => SessionFields) | null } = { make: null };

const held = new WeakMap<ClientSession, Uint8Array[]>();
const waiting = new Set<ClientSession>();

let asked: Promise<unknown> | null = null;

/** The fields' code, fetched once. A fetch that fails may be asked again. */
export function askFields(): Promise<unknown> {
  return (asked ??= import("./fields-late.ts").then(
    () => {
      for (const s of waiting) give(s);
      waiting.clear();
    },
    (e: unknown) => {
      asked = null;
      throw e;
    },
  ));
}

/** Hands a session what was kept for it, once the code has come. */
function give(s: ClientSession): void {
  const make = FIELDS_CODE.make;
  if (!make) return;
  s.fields ??= make(s);
  for (const bytes of held.get(s) ?? []) s.fields.read(bytes);
  held.delete(s);
}

messages.add({
  kind: S_FIELDS,
  read(s, r) {
    const bytes = r.blob(FIELDS_FEED_MOST);
    if (r.overflow) return;
    if (s.fields) {
      s.fields.read(bytes);
      return;
    }
    const list = held.get(s);
    if (list) list.push(bytes);
    else held.set(s, [bytes]);
    if (FIELDS_CODE.make) give(s);
    else {
      waiting.add(s);
      void askFields().catch(() => {});
    }
  },
});
