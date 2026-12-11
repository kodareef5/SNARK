// The radio a survivor tunes (CMD_RADIO): the car or boat it drives, else a radio in its hand. Only a driver tunes a
// vehicle; its passengers and everyone near hear it from the vehicle's state. Nothing of it is saved.

import type { BitReader } from "../shared/net/codec.ts";
import { RESULT_DENIED, RESULT_INVALID, RESULT_OK, SESSION_ALIVE } from "../shared/net/protocol.ts";
import { GEAR_HELD } from "../shared/sim/entities.ts";
import { hasHorn } from "../shared/sim/vehicle.ts";
import { RADIO_MOST } from "../shared/sound/radio.ts";
import type { Client } from "./game.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

/** The station a survivor's radio was last tuned to, kept while it is put away. */
const TUNED = part(() => ({ station: 0 }));

export class Radio {
  private readonly world: ServerWorld;
  private readonly records: Records;
  /** The radio's content index, or -1 where the content has none. */
  private readonly item: number;

  constructor(world: ServerWorld, records: Records) {
    this.world = world;
    this.records = records;
    this.item = world.reg.index.get("core:radio") ?? -1;
  }

  /** CMD_RADIO: station u8. */
  tune(c: Client, r: BitReader): number {
    const station = r.u8();
    if (r.overflow || station > RADIO_MOST) return RESULT_INVALID;
    const rec = this.records.byPid.get(c.pid), ents = this.world.ents;
    if (!c.active || c.closed || c.state !== SESSION_ALIVE || c.ent < 0 || !rec || rec.dead || rec.out) return RESULT_DENIED;
    if (c.drive >= 0 && hasHorn(this.world.reg.vehicle[ents.kind[c.drive]!])) {
      ents.vehicleRadio[ents.vrow[c.drive]!] = station;
      return RESULT_OK;
    }
    if (ents.gears.get(c.ent)?.[GEAR_HELD] !== this.item) return RESULT_DENIED;
    rec.own(TUNED).station = station;
    ents.setRadio(c.ent, station);
    return RESULT_OK;
  }

  /** The station a body sends for `item` in its hand: its radio's, or 0 for anything else. */
  held(rec: EntityRecord, item: number): number {
    return item === this.item ? (rec.part(TUNED)?.station ?? 0) : 0;
  }
}
