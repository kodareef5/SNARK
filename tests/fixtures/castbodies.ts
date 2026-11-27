// Cast's bodies as plain points for the stage's tests: each walks toward its goal at its pace every tick; all are awake
// (players are near) and alive until removed. No cars: scenes that drive are not cast without the capability.

import type { CastBodies } from "../../server/cast/stage.ts";
import type { CastCity } from "./castworld.ts";

export class FakeBodies implements CastBodies {
  readonly at_ = new Map<number, { x: number; z: number; tx: number; tz: number; pace: number; emote: string }>();
  readonly said: string[] = [];
  readonly emotes: string[] = [];
  private next = 1;
  private readonly city: CastCity;
  constructor(city: CastCity) {
    this.city = city;
  }
  spawn(_c: unknown, _a: unknown, x: number, z: number): number {
    const pid = this.next++;
    this.at_.set(pid, { x, z, tx: x, tz: z, pace: 0, emote: "" });
    return pid;
  }
  remove(pid: number) {
    this.at_.delete(pid);
  }
  alive(pid: number) {
    return this.at_.has(pid);
  }
  at(pid: number) {
    const b = this.at_.get(pid);
    return b ? { x: b.x, y: 0, z: b.z } : null;
  }
  awake() {
    return true;
  }
  place(pid: number, x: number, z: number) {
    const b = this.at_.get(pid)!;
    b.x = x;
    b.z = z;
  }
  goTo(pid: number, x: number, z: number, pace: number) {
    Object.assign(this.at_.get(pid)!, { tx: x, tz: z, pace });
  }
  arrived(pid: number, r: number) {
    const b = this.at_.get(pid)!;
    return Math.hypot(b.tx - b.x, b.tz - b.z) <= r;
  }
  face() {}
  emote(pid: number, id: string) {
    this.at_.get(pid)!.emote = id;
    this.emotes.push(id);
    return true;
  }
  stopEmote(pid: number) {
    const b = this.at_.get(pid);
    if (b) b.emote = "";
  }
  say(_pid: number, name: string, text: string) {
    this.said.push(`${name}: ${text}`);
  }
  // No cars in these tests: scenes that drive are not cast without the capability.
  spawnCar() {
    return -1;
  }
  removeCar() {}
  door() {
    return null;
  }
  board() {
    return false;
  }
  seated() {
    return false;
  }
  alight() {
    return false;
  }
  car() {
    return null;
  }
  drive() {}
  hold() {}
  attack() {
    return false;
  }
  calm() {}
  fighting() {
    return false;
  }
  /** Each body walks toward its goal a tick's worth at its pace. */
  move() {
    for (const b of this.at_.values()) {
      if (!b.pace) continue;
      const dx = b.tx - b.x, dz = b.tz - b.z, d = Math.hypot(dx, dz);
      const v = ([0, 1.3, 2.5, 5.5][b.pace] ?? 2.5) / this.city.rate;
      if (d <= v) (b.x = b.tx), (b.z = b.tz);
      else (b.x += (dx / d) * v), (b.z += (dz / d) * v);
    }
  }
}
