// A player a link from the server watches its own survivor led to a place, on foot or in the flight suit, then takes it
// back with W: what its page drew of its own body each frame, and what its prediction counted (client/core/led-late.ts).

import "../../client/core/led-late.ts";
import { ledBody } from "../../client/core/led-late.ts";
import { KEY_EE } from "../../client/core/led-load.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { LinkOptions } from "../../shared/net/loopback.ts";
import { camp, field, screen, shown, type Place, type Spot } from "../kit/kit.ts";
import { suitUp } from "./led-suit.ts";

export interface LedWatched {
  /** Metres a second the body runs at, the fastest the server had it go while led, and the metres its page drew it move while led. */
  speed: number;
  top: number;
  moved: number;
  /** Frames its page drew it off the ground while led, by the pose's own word. */
  aloft: number;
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
  /** Whether the server still led it a second after the key, and the corrections its prediction counted from the take on. */
  led: boolean;
  corrections: number;
}

/**
 * Ada is led from the place's spot to `to` (metres from it) for `seconds`, running, over `link`; then W is held for a
 * second. With `fly` she wears the flight suit and the trip is flown.
 */
export function watchLed(link: LinkOptions, to: Spot, seconds: number, place: Place = field(), fly = false): LedWatched {
  // No cheats: the console's answer to them is not waited for as long as a slow link takes.
  const { h, ada, at } = camp({ place, screen: true, link, cheats: false });
  try {
    if (fly) suitUp(h, ada);
    const view = screen(h, ada), app = view.app, own = app.director.own, c = h.client(ada)!, lead = h.host.led;
    const ents = h.world.ents, e = h.ent(ada), move = h.reg.move[ents.kind[e]!]!;
    const out: LedWatched = { speed: move.walkSpeed * move.sprintMul, top: 0, moved: 0, aloft: 0, most: 0, back: 0, chip: [], orbit: [], resumed: -1, offset: 0, faded: -1, led: true, corrections: 0 };
    // Dressed by the server's hands, its page was corrected once: the suit is news to its prediction.
    const corrected = ada.stats.corrections + ada.stats.stateCorrections;
    if (lead.take(c) !== "" || lead.go(c, at.x + to.x, NaN, at.z + to.z, { run: true, fly }) !== "" || lead.flying(c) !== fly) throw new Error("ada could not be led");
    let x = own.x, y = own.y, z = own.z, px = 0, py = 0, pz = 0;
    h.run(seconds * 1000, () => {
      const dx = own.x - x, dy = own.y - y, dz = own.z - z, d = Math.hypot(dx, dy, dz);
      out.moved += d;
      if (d > out.most) out.most = d;
      out.top = Math.max(out.top, Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!));
      if (!own.state.grounded) out.aloft++;
      // Steps under a millimetre are a body standing: they have no way to turn back on.
      if (d > 1e-3 && Math.hypot(px, py, pz) > 1e-3 && dx * px + dy * py + dz * pz < 0) out.back++;
      [x, y, z, px, py, pz] = [own.x, own.y, own.z, dx, dy, dz];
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
    out.corrections = ada.stats.corrections + ada.stats.stateCorrections - corrected;
    return out;
  } finally {
    h.host.shutdown();
  }
}
