// The server's field table and the hook a stopped shot or blast strikes a field's pool through. The fields engine fills
// in the pool, its life and its feed; combat only stops shots at the shells and asks the pool what it took.

import { Fields } from "../shared/sim/fields.ts";
import type { Source } from "./combat.ts";
import type { SkyTaken } from "./sky.ts";

/** What a field's pool took of a blow on row `id` at `share` of its strength; `heavy` is a blast or a missile. */
export type FieldStrike = (id: number, src: Source, share: number, heavy: boolean, x: number, y: number, z: number) => SkyTaken;

const STOPPED: SkyTaken = { taken: 0, blocked: true, killed: false };

export class ServerFields {
  readonly table: Fields;
  /** Unset, a shell stops what meets it and its pool takes nothing. */
  strike: FieldStrike = () => STOPPED;

  constructor(cellsX: number, cellsZ: number) {
    this.table = new Fields(cellsX, cellsZ);
  }
}
