// Entries are populated from a player's own instructions or a witnessed encounter.
import { moved } from "../saved.ts";
import { memory, point, whole } from "./memory.ts";

export interface Contact {
  map: number;
  pid: number;
  standing: "trust" | "avoid" | "watching" | "hostile";
  x: number;
  z: number;
  seen: number;
  until: number;
}
export const contacts = memory<Contact>("contacts", 8192, 48, c => point(c) && whole(c.map) && whole(c.pid) && c.pid > 0 &&
  ["trust", "avoid", "watching", "hostile"].includes(c.standing) && whole(c.seen) && whole(c.until),
  (c, d) => { c.seen = moved(c.seen, d); c.until = moved(c.until, d); });
