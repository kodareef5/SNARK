// Cast's bodies as plain points for the stage's tests: each walks toward its goal at its pace every tick; all are awake
// (players are near) and alive until removed. No cars: scenes that drive are not cast without the capability. Each carries
// its archetype's items and a bag rolled as the server rolls one, and hands or drops them as the server's would.

import type { Archetype } from "../../shared/cast/catalogue.ts";
import { Rng } from "../../shared/rng.ts";
import { rollBag } from "../../server/cast/people.ts";
import type { CastBag, CastBodies } from "../../server/cast/stage.ts";
import type { CastCity } from "./castworld.ts";

export class FakeBodies implements CastBodies {
  readonly at_ = new Map<number, { x: number; z: number; tx: number; tz: number; pace: number; emote: string }>();
  readonly said: string[] = [];
  readonly emotes: string[] = [];
  /** What each body carries, what it holds, and what was dropped at whose feet. */
  readonly bags = new Map<number, Map<string, number>>();
  readonly held = new Map<number, string>();
  readonly dropped: { pid: number; items: Record<string, number> }[] = [];
  /** Where handed items go: the test's survivors. */
  survivors: { give(name: string, item: string, n: number): number } | null = null;
  private next = 1;
  private readonly city: CastCity;
  private readonly rng = new Rng(77);
  constructor(city: CastCity) {
    this.city = city;
  }
  spawn(_c: unknown, a: Archetype, x: number, z: number): number {
    const pid = this.next++;
    this.at_.set(pid, { x, z, tx: x, tz: z, pace: 0, emote: "" });
    const bag = new Map<string, number>();
    for (const [item, n] of Object.entries({ ...a?.items })) bag.set(item, n);
    for (const [item, n] of Object.entries(a ? rollBag(a, this.rng) : {})) bag.set(item, (bag.get(item) ?? 0) + n);
    this.bags.set(pid, bag);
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
  equip(pid: number, items: Readonly<Record<string, number>>) {
    const bag = this.bags.get(pid);
    for (const [item, n] of Object.entries(items)) bag?.set(item, (bag.get(item) ?? 0) + n);
  }
  hold(pid: number, item: string | null) {
    if (item && this.bags.get(pid)?.get(item)) this.held.set(pid, item);
    else this.held.delete(pid);
  }
  attack(_pid: number, _target: { pid: number } | { player: string }) {
    return false;
  }
  calm() {}
  fighting() {
    return false;
  }
  readonly bag: CastBag = {
    carried: (pid) => ({ items: Object.fromEntries([...(this.bags.get(pid) ?? [])].filter(([, n]) => n > 0)), held: this.held.get(pid) ?? null }),
    hand: (pid, player, item, n) => {
      const bag = this.bags.get(pid), have = bag?.get(item) ?? 0;
      if (!bag || have < n || !this.survivors) return 0;
      bag.set(item, have - n);
      return this.survivors.give(player, item, n);
    },
    drop: (pid, items) => {
      const bag = this.bags.get(pid), out: Record<string, number> = {};
      let n = 0;
      for (const item of items) {
        const k = bag?.get(item) ?? 0;
        if (!k) continue;
        out[item] = k;
        n += k;
        bag!.delete(item);
      }
      if (n) this.dropped.push({ pid, items: out });
      return n;
    },
  };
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
