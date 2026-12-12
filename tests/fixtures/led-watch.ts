// A player a link from the server watches its own survivor led to a place, then takes it back with W: what its page drew
// of its own body each frame, and what its prediction counted (client/core/led-late.ts).

import "../../client/core/led-late.ts";
import { ledBody } from "../../client/core/led-late.ts";
import { KEY_EE } from "../../client/core/led-load.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { LinkOptions } from "../../shared/net/loopback.ts";
import { camp, field, screen, shown, type Place, type Spot } from "../kit/kit.ts";

export interface LedWatched {
  /** Metres a second the body runs at, and the metres its page drew it move while led. */
  speed: number;
  moved: number;
  /** While led: the longest drawn step in a frame, in metres, and the frames a step turned back on the one before. */
  most: number;
  back: number;
  /** The chip's words and whether the orbit camera was on, while led and a second after the hand-back. */
  chip: (string | null)[];
  orbit: boolean[];
  /** Ticks from W going down to the page predicting its body again. */
  resumed: number;
  /** Metres the drawn body was from the predicted one when the page took it up, and the milliseconds until none was left. */
  offset: number;
  faded: number;
  /** Whether the server still led it a second after the key, and the corrections its prediction counted in all. */
  led: boolean;
  corrections: number;
}

/** Ada is led from the place's spot to `to` (metres from it) for `seconds`, running, over `link`; then W is held for a second. */
export function watchLed(link: LinkOptions, to: Spot, seconds: number, place: Place = field()): LedWatched {
  // No cheats: the console's answer to them is not waited for as long as a slow link takes.
  const { h, ada, at } = camp({ place, screen: true, link, cheats: false });
  try {
    const view = screen(h, ada), app = view.app, own = app.director.own, c = h.client(ada)!, lead = h.host.led;
    const move = h.reg.move[h.world.ents.kind[h.ent(ada)]!]!;
    const out: LedWatched = { speed: move.walkSpeed * move.sprintMul, moved: 0, most: 0, back: 0, chip: [], orbit: [], resumed: -1, offset: 0, faded: -1, led: true, corrections: 0 };
    if (lead.take(c) !== "" || lead.go(c, at.x + to.x, NaN, at.z + to.z, { run: true }) !== "") throw new Error("ada could not be led");
    let x = own.x, z = own.z, px = 0, pz = 0;
    h.run(seconds * 1000, () => {
      const dx = own.x - x, dz = own.z - z, d = Math.hypot(dx, dz);
      out.moved += d;
      if (d > out.most) out.most = d;
      // Steps under a millimetre are a body standing: they have no way to turn back on.
      if (d > 1e-3 && Math.hypot(px, pz) > 1e-3 && dx * px + dz * pz < 0) out.back++;
      [x, z, px, pz] = [own.x, own.z, dx, dz];
    });
    out.chip.push(shown(view, KEY_EE + 1));
    out.orbit.push(app.director.orbit.on);
    app.key("KeyW", true);
    const pressed = h.world.tick, began = h.now;
    h.run(1000, (now) => {
      if (out.resumed < 0 && ada.predicting) out.resumed = h.world.tick - pressed;
      const off = ledBody(app.director).offset;
      if (off > out.offset) out.offset = off;
      if (out.resumed >= 0 && out.faded < 0 && off === 0) out.faded = now - began - (out.resumed * 1000) / TICK_RATE;
    });
    app.key("KeyW", false);
    out.chip.push(shown(view, KEY_EE + 1));
    out.orbit.push(app.director.orbit.on);
    out.led = lead.has(c);
    out.corrections = ada.stats.corrections + ada.stats.stateCorrections;
    return out;
  } finally {
    h.host.shutdown();
  }
}
