// Trims, base meshing, rooms and plates (bases-late.ts) come after the first
// frame. The near store asks for them on its second frame, or at once when it lays out a chunk with a player's pieces.
// Until they come a chunk's pieces are drawn as their instances, every one whether inside rooms or not, and none hides
// what stands behind it. Once they come the chunks laid out without them are laid out again a few a frame.

import type { Trims, borderBit } from "./trims.ts";
import type { GeneratorRotors } from "./generator-rotor.ts";
import type { BaseMeshes } from "./base-mesh.ts";
import type { BasePlates } from "./base-occluders.ts";
import type { RoomFinder, Rooms } from "./rooms.ts";

/** A kind that is no plate (base-occluders.ts BasePlates.plate). */
export const PLATE_NONE = 0;
/** Metres from the camera within which a plate is left out, besides the near plane's reach: a piece's faces stand that far off its middle at most. */
export const PLATE_CLEAR = 0.3;
/** Per door slot: open when the rooms were found, and between outside air and an inside room then. */
export const DOOR_OPEN = 1;
export const DOOR_FRONTIER = 2;

export interface BasesCode {
  readonly Trims: typeof Trims;
  readonly borderBit: typeof borderBit;
  readonly GeneratorRotors: typeof GeneratorRotors;
  readonly BaseMeshes: typeof BaseMeshes;
  readonly BasePlates: typeof BasePlates;
  readonly RoomFinder: typeof RoomFinder;
  readonly Rooms: typeof Rooms;
}

/** The bases' code, once it has come. */
export const BASES_CODE: { late: BasesCode | null } = { late: null };

let asked: Promise<unknown> | null = null;

/** The bases' code, fetched once. A fetch that fails may be asked again. */
export function askBases(): Promise<unknown> {
  return (asked ??= import("./bases-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}
