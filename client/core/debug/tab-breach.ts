import { STAMINA_UNITS } from "../../../shared/sim/character.ts";
import type { DebugBar } from "./debug.ts";
import type { Draw } from "./draw.ts";
import type { Tab } from "./tab.ts";

export class BreachTab implements Tab {
  readonly name = "Breach";

  shown(d: DebugBar): boolean {
    const s = d.app.session;
    return s.driving >= 0 && !!s.registry.tamedMove[s.own.kind]?.breach;
  }

  lay(d: DebugBar, draw: Draw, x: number, y: number, w: number): void {
    const s = d.app.session, b = s.own;
    const speed = Math.hypot(b.vx, b.vy, b.vz), path = Math.atan2(b.vy, Math.hypot(b.vx, b.vz));
    let at = y + draw.heading(x, y, w, "SHARK BREACH");
    at += draw.pair(x, at, w, "Speed", `${speed.toFixed(1)} m/s`);
    at += draw.pair(x, at, w, "Rise", `${b.vy.toFixed(1)} m/s`);
    at += draw.pair(x, at, w, "Body pitch / path pitch", `${(b.tilt * 360 / 65536).toFixed(1)}° / ${(path * 180 / Math.PI).toFixed(1)}°`);
    at += draw.pair(x, at, w, "Stamina", `${(b.stamina / STAMINA_UNITS).toFixed(1)} / ${b.staminaMax}`);
    draw.pair(x, at, w, "Prediction corrections", String(s.stats.corrections));
  }
}
