// The pilot sees and hears the jet on the input tick. Only the server's reply draws a line or reports a hit.

import { TICK_RATE } from "../../shared/coords.ts";
import { EVENT_SHOT } from "../../shared/net/protocol.ts";
import type { ClientSession } from "./session.ts";

export class PilotFeedback {
  private driver = -1;
  private next = 0;
  private rounds = 0;
  private left = 0;
  private readonly pending: number[] = [];

  frame(s: ClientSession): void {
    const arms = s.arms.now, id = arms ? s.driving : -1;
    if (id !== this.driver) {
      this.driver = id;
      this.next = this.rounds = this.left = this.pending.length = 0;
    }
    if (id < 0 || !arms) return;
    const reg = s.registry, gun = reg.vehicle[s.own.kind]?.weapons?.cannon;
    if (!gun) return;
    const tick = s.simTick, ammo = reg.index.get(gun.ammo), weapon = reg.index.get(gun.weapon);
    if (!ammo || !weapon || reg.ammoSpeed[ammo]! > 0) return;
    // An input lost in transit must not silence a later burst or reserve its last round.
    while (this.pending.length && tick - this.pending[0]! > TICK_RATE) this.pending.shift();
    for (const ev of s.events) {
      if (!this.pending.length) break;
      if (ev.kind !== EVENT_SHOT || ev.previewed || !ev.mine || ev.shooter !== id || ev.item !== ammo) continue;
      this.pending.shift();
      ev.previewed = true;
    }
    if (arms.rounds > this.rounds || tick - this.next > TICK_RATE) this.left = arms.rounds;
    this.rounds = arms.rounds;
    this.left = Math.min(this.left, arms.rounds);
    if (this.left <= 0 || tick < this.next || s.arms.primaryTick !== tick) return;
    this.next = tick + Math.max(1, Math.round(gun.interval * TICK_RATE));
    this.pending.push(tick);
    this.left--;
    const { x, y, z } = s.own;
    s.fired.push({ vehicle: id, ammo, weapon, x, y, z, yaw: 0, pitch: 0, cone: 0, seed: tick, draw: 0 });
  }
}
