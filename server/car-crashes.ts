import { writeCrash, type RoadImpact } from "../shared/net/car-crash.ts";
import { EVENT_CRASH, S_EVENT } from "../shared/net/protocol.ts";
import type { GameServer } from "./game.ts";

export function tellCarCrash(game: GameServer, hit: RoadImpact): void {
  for (const c of game.clients) {
    if (!c?.active || c.closed || c.ent < 0 || (Math.hypot(c.body.x - hit.x, c.body.y - hit.y, c.body.z - hit.z) > 90 && !game.eyes.shows(c, hit.x, hit.y, hit.z))) continue;
    const w = game.begin(S_EVENT);
    w.u8(EVENT_CRASH);
    writeCrash(w, hit);
    game.endOwn(c);
  }
}
