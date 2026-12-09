// What an ion strike is heard by. Nothing is sent for its sounds: each client hears the strikes it is told (S_ION) at the
// tick they are drawn at (ion-part.ts). While one is warned of, its column hums from nearest the ear along its height,
// rising from a murmur to full as the warning runs, and stops as it is called off. Its beam cracks as it comes down,
// heard as late as its distance makes it. Both are placed a metre from the ear toward where they are, at a level by
// distance, as a map event's hum is, so they are heard kilometres off. One loop a strike.

import { TICK_RATE } from "../../../shared/coords.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import type { IonShown } from "../ion-part.ts";
import { ION_WARNING, ionLook, newIonLook } from "../render/passes/ion.ts";
import type { Hear } from "./bodies.ts";
import type { Ear } from "./mixer.ts";
import type { OwnedLoop, SoundProducer } from "./sounds.ts";

const K = { hum: cueKey("ion/hum"), crack: cueKey("ion/crack") };

/** Who a strike's sounds are asked of: an owner with no takes yet, so each cue's fallback plays. */
export const ION_OWNER = "core:ion_cannon";
/** The first of the loops' numbers that are the strikes': one a strike id. */
export const ION_LOOPS = 70_000_000;
/** Metres within which a hum or a crack is full, and past which it is not heard. */
export const ION_NEAR = 200;
export const ION_REACH = 4000;
/** Metres of the column that can be heard from a high eye. */
const HUM_HEIGHT = 1500;
/** Metres a second sound travels and the crack's longest and latest delays in seconds. */
const SOUND_SPEED = 343;
const CRACK_LATEST = 12;
const CRACK_FRESH = 1;

/** How loud a strike `far` metres off is: full near and nothing at ION_REACH. */
export const ionLoudness = (far: number): number => (far <= ION_NEAR ? 1 : far >= ION_REACH ? 0 : ((ION_REACH - far) / (ION_REACH - ION_NEAR)) ** 2);

export class IonHearing implements SoundProducer {
  private readonly from: { readonly shown: IonShown | null };
  private readonly look = newIonLook();
  /** Strike ids whose hum is on, and whose fall was heard or passed by. */
  private readonly humming = new Set<number>();
  private readonly cracked = new Set<number>();
  private readonly kept = new Set<number>();
  /** The music's stinger for a beam seen coming down within hearing (music.ts), until the sounds take it. */
  sting = "";

  /** `from` holds the strikes as last handed on (ion-part.ts). */
  constructor(from: { readonly shown: IonShown | null }) {
    this.from = from;
  }

  update(ear: Readonly<Ear>, owner: (id: string) => number, hear: Hear, loop: OwnedLoop): void {
    const shown = this.from.shown;
    if (!shown) return;
    const who = owner(ION_OWNER), tick = shown.tick, list = shown.strikes, look = this.look, kept = this.kept;
    kept.clear();
    for (let i = 0; i < list.length; i++) {
      const k = list[i]!;
      kept.add(k.id);
      // The column is heard from its point nearest the ear; the crack from where the beam met.
      const top = k.y + HUM_HEIGHT, cy = Math.max(k.y, Math.min(top, ear.y));
      const dx = k.x - ear.x, dz = k.z - ear.z;
      const far = Math.hypot(dx, cy - ear.y, dz);
      if (ionLook(k, tick, look) === ION_WARNING) {
        const level = (0.25 + 0.75 * look.u * look.u) * look.left * ionLoudness(far);
        this.near(loop, ear, ION_LOOPS + k.id, who, K.hum, k.x, cy, k.z, far, level);
        this.humming.add(k.id);
      } else if (this.humming.delete(k.id)) loop(ION_LOOPS + k.id, who, K.hum, k.x, cy, k.z, 0, false, false);
      if (k.struck < 0 || this.cracked.has(k.id) || tick < k.struck) continue;
      this.cracked.add(k.id);
      const meet = Math.hypot(dx, k.y - ear.y, dz), gone = (tick - k.struck) / TICK_RATE;
      const delay = Math.min(CRACK_LATEST, meet / SOUND_SPEED) - gone;
      // Told of a fall long past, or one whose sound would have reached the ear already: nothing is heard now.
      if (delay < -CRACK_FRESH) continue;
      if (gone < CRACK_FRESH && meet < ION_REACH) this.sting = "sting_ion";
      const level = Math.max(0.15, ionLoudness(meet * 0.5));
      const s = meet > 1 ? 1 / meet : 0;
      hear(who, K.crack, -1, ear.x + dx * s, ear.y + (k.y - ear.y) * s, ear.z + dz * s, 0, level, false, Math.max(0, delay));
    }
    // What is no longer kept goes quiet and is forgotten.
    for (const id of this.humming) if (!kept.has(id)) {
      this.humming.delete(id);
      loop(ION_LOOPS + id, who, K.hum, ear.x, ear.y, ear.z, 0, false, false);
    }
    for (const id of this.cracked) if (!kept.has(id)) this.cracked.delete(id);
  }

  /** A loop placed a metre from the ear toward (x, y, z), `far` metres off. */
  private near(loop: OwnedLoop, ear: Readonly<Ear>, id: number, who: number, key: number, x: number, y: number, z: number, far: number, level: number): void {
    const s = far > 1 ? 1 / far : 0;
    loop(id, who, key, ear.x + (x - ear.x) * s, ear.y + (y - ear.y) * s, ear.z + (z - ear.z) * s, level, level > 0.01, false);
  }
}
