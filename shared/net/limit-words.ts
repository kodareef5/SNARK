// The same counts appear on the ghost, in a plan report and at the admin console.

import type { LimitDetail } from "./placed.ts";
import { PLACED_CHUNK, PLACED_COUNTS, PLACED_PLATFORM_BOUNDS, PLACED_PLATFORM_DEFENCE, PLACED_PLATFORM_GATES, PLACED_PLATFORM_PIECES, PLACED_PLATFORM_REACH, PLACED_PLATFORM_STOREY, PLACED_PLATFORMS, PLACED_SLOTS, PLACED_SMALL } from "./protocol.ts";

export function limitWords(by: LimitDetail, capOnly = false): string {
  const cap = by.b.toLocaleString("en-US");
  const count = capOnly ? cap : `${by.a.toLocaleString("en-US")} of ${cap}`;
  if (by.detail === PLACED_COUNTS) return `${count} structures within 96 m`;
  if (by.detail === PLACED_SMALL) return `${count} structures within ${by.radius} m`;
  if (by.detail === PLACED_CHUNK) return `${count} structures in this chunk`;
  if (by.detail === PLACED_SLOTS) return `${count} slots used in this chunk`;
  if (by.detail === PLACED_PLATFORMS) return `${count} platforms on the map`;
  if (by.detail === PLACED_PLATFORM_PIECES) return `${count} structures on this platform`;
  if (by.detail === PLACED_PLATFORM_GATES) return `${count} gateways on this platform`;
  if (by.detail === PLACED_PLATFORM_DEFENCE) return `${cap} turrets or spike walls allowed on this platform`;
  if (by.detail === PLACED_PLATFORM_STOREY) return capOnly ? `${cap} storey on this platform` : `storey ${by.a} on this platform, limit ${cap}`;
  if (by.detail === PLACED_PLATFORM_BOUNDS) return "Build above the 6 × 15 m deck, clear of the driver and under 12 m high";
  if (by.detail === PLACED_PLATFORM_REACH) {
    const metres = (by.b / 1000).toLocaleString("en-US");
    return capOnly ? `${metres} m from the platform` : `${(by.a / 1000).toLocaleString("en-US")} m from the platform, limit ${metres} m`;
  }
  return "";
}
