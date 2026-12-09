// Tells the clients near a body that goes out cold or comes round (EVENT_OUT), so that others hear it go down
// (client/core/sound/people.ts). Its own client knows from its body. It changes nothing the server judges.

import { EVENT_OUT, IMPACT_HEARD, S_EVENT } from "../shared/net/protocol.ts";
import type { GameServer } from "./game.ts";

export function tellOut(game: GameServer, e: number, out: boolean): void {
  const ents = game.world.ents;
  const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
  for (const c of game.clients) {
    if (!c?.active || c.closed || c.ent === e) continue;
    const cx = c.ent >= 0 ? ents.x[c.ent]! : c.body.x, cz = c.ent >= 0 ? ents.z[c.ent]! : c.body.z;
    if ((cx - x) * (cx - x) + (cz - z) * (cz - z) > IMPACT_HEARD * IMPACT_HEARD && !game.eyes.shows(c, x, y, z)) continue;
    const w = game.begin(S_EVENT);
    w.u8(EVENT_OUT);
    w.u32(ents.handleOf(e));
    w.bool(out);
    game.endOwn(c);
  }
}
