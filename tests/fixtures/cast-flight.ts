// A Cast pilot and a player fly on the coastal test map in the real server.
import type { Body } from "../../server/cast/verbs/api.ts";
import type { Scene, Step } from "../../shared/cast/catalogue.ts";
import type { CastSettings, Story } from "../../shared/cast/state.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { coastMap } from "./coast.ts";
import { Harness } from "./net.ts";

export function coast(cast: Partial<CastSettings> = {}) {
  const h = new Harness({ entityRadius: 1 }, 5, 30, { dev: true, cast: { hostility: 1, model: "", activity: 0, prey: false, ...cast }, wakeRadius: 1, map: writeMap(coastMap()) });
  const ana = h.join("Ana");
  h.run(1500);
  h.say(ana, "enablecheats");
  const ch = h.host.cast, ents = h.world.ents;
  ch.stage.logging = true;
  const ent = (pid: number) => h.host.records.entOf.get(pid) ?? -1;
  const at = (pid: number) => {
    const e = ent(pid);
    return e < 0 ? null : { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]!, grounded: (ents.flags[e]! & F_GROUNDED) !== 0, speed: Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) };
  };
  const bodies = (ch.stage as unknown as { byPid: Map<number, Body> }).byPid;
  const body = (s: Story, role: string) => [...bodies.values()].find((b) => b.part?.role === role && b.storyId === s.id);
  const client = h.server.clients.find((c) => c?.name === "Ana")!;
  return { h, ana, ch, ents, ent, at, body, client };
}

/** A pilot who flies to its place and lands there, stays a while at the controls, and flies off. */
export function landing(ch: ReturnType<typeof coast>["ch"], id: string, then: Step[] = [{ do: "wait", s: [6, 6] }]): void {
  const sc: Scene = {
    id, name: id, about: "", roles: [{ role: "pilot", archetypes: ["cast:pilot"], count: [1, 1] }], place: { tags: ["park"] },
    script: { pilot: [{ do: "fly", to: "place", land: true, stay: true }, ...then, { do: "leave", pace: "drive" }] },
    tags: ["calm", "vehicle"], needs: ["fly"], weight: 0, cooldown: 0, most: 900, vehicles: ["core:helicopter"],
  };
  ch.cast.scenes.set(id, sc);
}
