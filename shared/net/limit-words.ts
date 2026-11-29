// The same counts appear on the ghost, in a plan report and at the admin console.

import type { LimitDetail } from "./placed.ts";
import { PLACED_CHUNK, PLACED_COUNTS, PLACED_SLOTS, PLACED_SMALL } from "./protocol.ts";

export function limitWords(by: LimitDetail, capOnly = false): string {
  const cap = by.b.toLocaleString("en-US");
  const count = capOnly ? cap : `${by.a.toLocaleString("en-US")} of ${cap}`;
  if (by.detail === PLACED_COUNTS) return `${count} structures within 96 m`;
  if (by.detail === PLACED_SMALL) return `${count} structures within ${by.radius} m`;
  if (by.detail === PLACED_CHUNK) return `${count} structures in this chunk`;
  if (by.detail === PLACED_SLOTS) return `${count} slots used in this chunk`;
  return "";
}
